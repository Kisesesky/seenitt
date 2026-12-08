// 외부 공개 주소 만들기.
// 피클 같은 외부 AI는 인터넷 너머에 있어서 내 맥(127.0.0.1)에 바로 못 들어온다.
// "외부 AI 전용 서버"만 인터넷에 연다. (화면과 설정은 계속 내 맥에서만 열린다.)
//
// 1순위: Tailscale Funnel — 고정 주소 (https://내맥이름.tailnet이름.ts.net). 다시 켜도 안 바뀐다.
// 2순위: cloudflared 임시 터널 — Tailscale이 없을 때만. 켤 때마다 주소가 바뀐다.
// PUBLIC_URL 환경변수를 주면 둘 다 쓰지 않고 그 주소를 쓴다.

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { findBin } = require('./cli');

const state = { status: 'off', url: null, error: null, mode: null, actionUrl: null };
let child = null;
let busy = false;

function info() {
  if (process.env.PUBLIC_URL) return { status: 'on', url: process.env.PUBLIC_URL, error: null, fixed: true, mode: 'manual' };
  return { ...state, fixed: state.mode === 'funnel' };
}

// ── Tailscale Funnel ──────────────────────────────────────

function tailscaleBin() {
  if (process.env.TAILSCALE_BIN) return process.env.TAILSCALE_BIN;
  const app = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  if (fs.existsSync(app)) return app;
  return findBin('TAILSCALE_BIN', 'tailscale');
}

// 맥 앱 안의 Tailscale은 이 값이 있어야 창을 띄우지 않고 명령어로 동작한다.
const TS_ENV = { ...process.env, TAILSCALE_BE_CLI: '1' };

function ts(bin, args, timeout = 15000) {
  return new Promise(resolve => {
    execFile(bin, args, { env: TS_ENV, timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
    });
  });
}

async function funnelUrl(bin) {
  const r = await ts(bin, ['status', '--json']);
  if (!r.ok) return null;
  try {
    const name = JSON.parse(r.out).Self.DNSName;
    return name ? 'https://' + name.replace(/\.$/, '') : null;
  } catch (_) {
    return null;
  }
}

async function funnelIsOn(bin, port) {
  const r = await ts(bin, ['funnel', 'status', '--json']);
  if (!r.ok) return false;
  return r.out.includes(`:${port}`) && /"AllowFunnel"\s*:\s*\{[^}]*true/.test(r.out);
}

async function startFunnel(bin, port) {
  Object.assign(state, { status: 'starting', mode: 'funnel', url: null, error: null, actionUrl: null });
  const url = await funnelUrl(bin);
  if (!url) {
    return Object.assign(state, { status: 'error', error: 'Tailscale에 로그인돼 있지 않은 것 같아요. 메뉴 막대의 Tailscale에서 로그인해 주세요.' });
  }
  if (await funnelIsOn(bin, port)) {
    console.log(`  외부 공개 주소(고정): ${url}`);
    return Object.assign(state, { status: 'on', url });
  }

  // 처음 한 번은 Tailscale 관리 페이지에서 Funnel을 허용해야 한다.
  // 그 경우 명령이 허용 링크를 출력하고 기다리므로, 링크를 화면에 보여 준다.
  child = spawn(bin, ['funnel', '--bg', String(port)], { env: TS_ENV });
  let out = '';
  const onData = d => {
    out += d;
    const link = out.match(/https:\/\/login\.tailscale\.com\/\S+/);
    if (link && state.status === 'starting') {
      Object.assign(state, {
        status: 'approval',
        actionUrl: link[0],
        error: '처음 한 번만 Tailscale에서 Funnel(외부 공개)을 허용해야 해요. 아래 링크를 열어 허용해 주세요.',
      });
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', e => {
    child = null;
    Object.assign(state, { status: 'error', error: e.message });
  });
  child.on('close', async code => {
    child = null;
    if (state.status === 'off') return;
    if (code === 0 || (await funnelIsOn(bin, port))) {
      console.log(`  외부 공개 주소(고정): ${url}`);
      Object.assign(state, { status: 'on', url, error: null, actionUrl: null });
    } else {
      Object.assign(state, { status: 'error', error: out.trim().slice(0, 400) || `Funnel을 켜지 못했어요 (종료 코드 ${code})` });
    }
  });
}

// ── cloudflared (Tailscale이 없을 때) ─────────────────────

function startCloudflared(bin, port) {
  Object.assign(state, { status: 'starting', mode: 'cloudflared', url: null, error: null, actionUrl: null });
  // ~/.cloudflared/config.yml 이 있으면 그 설정을 끌어와 모든 요청에 404를 줄 수 있어서 빈 설정을 쓴다.
  const emptyConfig = path.join(__dirname, '..', 'data', 'cloudflared-empty.yml');
  fs.mkdirSync(path.dirname(emptyConfig), { recursive: true });
  fs.writeFileSync(emptyConfig, '# AI 단톡방 전용 빈 설정 (일부러 비워 둠)\n');
  child = spawn(bin, ['tunnel', '--no-autoupdate', '--config', emptyConfig, '--url', `http://127.0.0.1:${port}`]);
  const onData = d => {
    const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && state.status !== 'on') {
      Object.assign(state, { status: 'on', url: m[0], error: null });
      console.log(`  외부 공개 주소(임시): ${m[0]}`);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', e => {
    child = null;
    Object.assign(state, { status: 'error', url: null, error: e.message });
  });
  child.on('close', code => {
    child = null;
    if (state.status !== 'off') Object.assign(state, { status: 'error', url: null, error: `터널이 꺼졌어요 (종료 코드 ${code})` });
  });
}

// ── 켜기 / 끄기 ───────────────────────────────────────────

function start(port) {
  if (process.env.PUBLIC_URL || child || busy || state.status === 'on') return info();
  const tsBin = tailscaleBin();
  if (tsBin) {
    busy = true;
    startFunnel(tsBin, port)
      .catch(e => Object.assign(state, { status: 'error', error: e.message }))
      .finally(() => { busy = false; });
    return info();
  }
  const cf = findBin('CLOUDFLARED_BIN', 'cloudflared');
  if (cf) {
    startCloudflared(cf, port);
    return info();
  }
  Object.assign(state, {
    status: 'error',
    error: 'Tailscale이나 cloudflared가 필요해요. Tailscale을 설치하고 로그인해 주세요.',
  });
  return info();
}

// 서버가 꺼질 때(stop()): cloudflared만 끈다. Funnel은 다음에 켤 때도 같은 주소로 쓰도록 그대로 둔다.
// "외부 공개 끄기" 버튼(stop(true)): Funnel도 끈다.
function stop(turnOffFunnel = false) {
  const wasFunnel = state.mode === 'funnel';
  Object.assign(state, { status: 'off', url: null, error: null, actionUrl: null });
  if (child) child.kill('SIGTERM');
  child = null;
  if (turnOffFunnel && wasFunnel) {
    const bin = tailscaleBin();
    if (bin) ts(bin, ['funnel', '--https=443', 'off']);
  }
  return info();
}

process.on('exit', () => child && state.mode === 'cloudflared' && child.kill('SIGTERM'));

module.exports = { start, stop, info };
