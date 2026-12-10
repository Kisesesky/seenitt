#!/usr/bin/env node
// SeenIt 실브라우저(Chrome/Chromium CDP) 데스크톱·모바일 뷰포트 자동 E2E 스모크 테스트
// 외부 npm 패키지 없이 Node 내장 fetch + WebSocket으로 동작한다.
// 실행: npm run test:browser (또는 CHROME_BIN=/path/to/chrome node scripts/e2e-browser.mjs)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);

const chromeBin = CHROME_CANDIDATES.find(p => { try { return fs.existsSync(p); } catch { return false; } });
if (!chromeBin) {
  console.error('[E2E] 로컬 Chrome/Chromium 실행 파일을 찾지 못했어요. CHROME_BIN 환경변수로 경로를 지정해 실행해 주세요.');
  process.exit(2);
}

function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seenit-browser-e2e-'));
  const proc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      SEENIT_DATA_DIR: dataDir,
      SEENIT_NO_EXTERNAL: '1',
      SEENIT_SKIP_AGENT_CHECK: '1',
      ALLOW_SLEEP: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ready = new Promise((resolve, reject) => {
    let out = '';
    const t = setTimeout(() => reject(new Error('서버 기동 시간 초과')), 10000);
    proc.stdout.on('data', d => {
      out += d.toString();
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) { clearTimeout(t); resolve(`http://127.0.0.1:${m[1]}`); }
    });
    proc.on('exit', c => { clearTimeout(t); reject(new Error(`서버 조기 종료 (${c})`)); });
  });
  return {
    ready,
    stop: () => { try { proc.kill('SIGTERM'); } catch {} fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

async function startChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seenit-chrome-'));
  const port = 9222 + Math.floor(Math.random() * 500);
  const proc = spawn(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const page = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl);
        if (page) { targets = page; break; }
      }
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  if (!targets) {
    try { proc.kill('SIGKILL'); } catch {}
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw new Error('헤드리스 Chrome CDP 연결에 실패했어요');
  }
  return {
    wsUrl: targets.webSocketDebuggerUrl,
    stop: () => { try { proc.kill('SIGTERM'); } catch {} fs.rmSync(userDataDir, { recursive: true, force: true }); },
  };
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.seq = 1;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails?.text || 'Uncaught exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push(msg.params.args.map(a => a.value || a.description).join(' '));
      }
    });
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'Eval error');
    return res.result?.value;
  }
}

async function runViewportChecks(cdp, baseUrl, label, { width, height, mobile }) {
  cdp.errors.length = 0;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await cdp.send('Page.navigate', { url: baseUrl });
  await new Promise(r => setTimeout(r, 1200));

  const tabs = [
    { name: 'home', desktop: '#rail-home', mobile: '#mob-nav [data-mnav="home"]' },
    { name: 'chat', desktop: '#rooms .room', mobile: '#mob-nav [data-mnav="chat"]' },
    { name: 'docs', desktop: '#rail-docs', mobile: '#mob-nav [data-mnav="docs"]' },
    { name: 'org', desktop: '#rail-org', mobile: '#mob-nav [data-mnav="org"]' },
    { name: 'code', desktop: '#rail-code', mobile: '#mob-nav [data-mnav="code"]' },
  ];
  for (const tab of tabs) {
    const sel = mobile ? tab.mobile : tab.desktop;
    const ok = await cdp.eval(`(() => {
      const btn = document.querySelector(${JSON.stringify(sel)});
      if (btn) btn.click();
      return !!btn;
    })()`);
    if (!ok) throw new Error(`[${label}] ${tab.name} 탭 버튼(${sel})을 찾지 못했어요`);
    await new Promise(r => setTimeout(r, 250));
    const overflow = await cdp.eval('document.documentElement.scrollWidth - window.innerWidth');
    if (overflow > 2) throw new Error(`[${label}] ${tab.name} 탭 가로 넘침 발생 (+${overflow}px)`);
  }

  // 빠른 이동 팔레트(Cmd+K) 열기·닫기 확인
  const paletteOk = await cdp.eval(`(() => {
    const btn = document.querySelector('[data-open-palette]') || document.getElementById('home-search-btn');
    if (!btn) return false;
    btn.click();
    const open = !document.getElementById('palette')?.hidden;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return open;
  })()`);
  if (!paletteOk) throw new Error(`[${label}] 빠른 이동 팔레트 열기에 실패했어요`);

  if (mobile) {
    const mobCheck = await cdp.eval(`(() => {
      const tabbar = getComputedStyle(document.getElementById('mob-nav')).display !== 'none';
      document.querySelector('#mob-nav [data-mnav="docs"]')?.click();
      const addFolderVisible = !!document.getElementById('df-add-mob') && getComputedStyle(document.getElementById('df-add-mob')).display !== 'none';
      return { tabbar, addFolderVisible };
    })()`);
    if (!mobCheck.tabbar) throw new Error('[mobile] 하단 탭바(#mob-nav)가 보이지 않아요');
    if (!mobCheck.addFolderVisible) throw new Error('[mobile] 문서함 + 새 폴더 칩(#df-add-mob)이 보이지 않아요');
  }

  if (cdp.errors.length) throw new Error(`[${label}] 콘솔/런타임 오류: ${cdp.errors.join(' | ')}`);
  console.log(`✓ [${label}] ${width}x${height} 5개 탭·가로 넘침·팔레트·콘솔 오류 0건 통과`);
}

const srv = startServer();
let chrome = null;
try {
  const baseUrl = await srv.ready;
  chrome = await startChrome();
  const ws = new WebSocket(chrome.wsUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  await runViewportChecks(cdp, baseUrl, 'desktop', { width: 1440, height: 900, mobile: false });
  await runViewportChecks(cdp, baseUrl, 'mobile', { width: 390, height: 844, mobile: true });
  ws.close();
} finally {
  if (chrome) chrome.stop();
  srv.stop();
}
