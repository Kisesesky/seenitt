const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const ROOT = path.resolve(__dirname, '..');

function loadIsolatedHandler() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seenit-e2e-'));
  const prevDataDir = process.env.SEENIT_DATA_DIR;
  process.env.SEENIT_DATA_DIR = dataDir;

  // 격리된 임시 DATA_DIR로 서버·저장소 모듈 새로 로드
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(ROOT + path.sep)) delete require.cache[k];
  }
  const agents = require('../agents');
  const store = require('../lib/store');
  const origCheckAll = agents.checkAll;
  agents.checkAll = async () => agents.list.map(a => ({ id: a.id, name: a.name, ok: false, detail: 'test-stub' }));
  const { handleRequest } = require('../server');

  function cleanup() {
    try { store.flush(); } catch (_) {}
    agents.checkAll = origCheckAll;
    if (prevDataDir === undefined) delete process.env.SEENIT_DATA_DIR;
    else process.env.SEENIT_DATA_DIR = prevDataDir;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  return { handleRequest, cleanup };
}

function invoke(handleRequest, { method = 'GET', url = '/', headers = {}, body = undefined, sse = false } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { host: '127.0.0.1:4317', ...headers };
    req.socket = { remoteAddress: '127.0.0.1' };
    req.destroy = () => req.emit('close');

    const resHeaders = {};
    const chunks = [];
    let status = 200;
    let settled = false;

    const res = new PassThrough();
    res.setHeader = (k, v) => { resHeaders[String(k).toLowerCase()] = v; };
    res.getHeader = k => resHeaders[String(k).toLowerCase()];
    res.writeHead = (code, hdrs = {}) => {
      status = code;
      for (const [k, v] of Object.entries(hdrs)) resHeaders[String(k).toLowerCase()] = v;
      return res;
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = JSON.parse(text); } catch (_) {}
      resolve({ status, headers: resHeaders, text, json });
    };
    res.on('data', chunk => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      if (sse && !settled && Buffer.concat(chunks).toString('utf8').includes('data:')) {
        req.emit('close');
        finish();
      }
    });
    res.on('end', finish);
    res.on('error', reject);

    Promise.resolve(handleRequest(req, res)).catch(reject);
    process.nextTick(() => {
      if (body !== undefined) {
        const payload = typeof body === 'string' ? body : JSON.stringify(body);
        req.emit('data', Buffer.from(payload));
      }
      req.emit('end');
    });
  });
}

test('E2E 스모크: 정적 자산·보안 헤더·CSRF·채팅·전역 검색·문서·폴더·홈·SSE 흐름', async t => {
  const { handleRequest, cleanup } = loadIsolatedHandler();
  t.after(cleanup);

  // 1. 메인 HTML·CSS·핵심 JS·PWA 매니페스트 및 보안 헤더 검증
  const indexRes = await invoke(handleRequest, { url: '/' });
  assert.equal(indexRes.status, 200);
  assert.equal(indexRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(indexRes.headers['x-frame-options'], 'DENY');
  assert.equal(indexRes.headers['referrer-policy'], 'no-referrer');
  assert.match(indexRes.headers['content-security-policy'] || '', /script-src 'self'/);
  assert.match(indexRes.text, /id="mob-nav"/);

  for (const asset of ['/css/app.css', '/js/00-theme.js', '/js/16-menu.js', '/js/17-palette.js', '/manifest.webmanifest', '/sw.js']) {
    const r = await invoke(handleRequest, { url: asset });
    assert.equal(r.status, 200, `${asset} 정적 자산 응답 실패`);
  }

  // 경로 탈출 차단 및 교차 출처(CSRF) 요청 차단 검증
  const traversal = await invoke(handleRequest, { url: '/..%2Fpackage.json' });
  assert.equal(traversal.status, 404);
  const csrf = await invoke(handleRequest, {
    method: 'POST',
    url: '/api/rooms',
    headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
    body: { name: '차단될 방' },
  });
  assert.equal(csrf.status, 403);

  // 2. 채팅방 생성 → 메시지 작성 → 조회 → 전역 검색(Cmd+K) 흐름
  const createdRoom = await invoke(handleRequest, {
    method: 'POST',
    url: '/api/rooms',
    headers: { 'content-type': 'application/json' },
    body: { name: 'E2E 점검방' },
  });
  assert.equal(createdRoom.status, 200);
  assert.ok(createdRoom.json.id);

  const roomId = createdRoom.json.id;
  const posted = await invoke(handleRequest, {
    method: 'POST',
    url: `/api/rooms/${roomId}/messages`,
    headers: { 'content-type': 'application/json' },
    body: { text: '모바일 E2E 스모크 키워드_9481 점검 완료' },
  });
  assert.equal(posted.status, 200);

  const roomState = await invoke(handleRequest, { url: `/api/rooms/${roomId}` });
  assert.equal(roomState.status, 200);
  assert.ok(roomState.json.messages.some(m => (m.text || '').includes('키워드_9481')));

  const searched = await invoke(handleRequest, { url: '/api/search?q=' + encodeURIComponent('키워드_9481') });
  assert.equal(searched.status, 200);
  assert.ok(Array.isArray(searched.json.hits));
  assert.ok(searched.json.hits.some(r => r.room === roomId && r.text.includes('키워드_9481')));

  // 3. 문서함 모바일 폴더 생성 API → 문서 작성 → 목록 조회 흐름
  const folderRes = await invoke(handleRequest, {
    method: 'POST',
    url: '/api/docs/folders',
    headers: { 'content-type': 'application/json' },
    body: { op: 'add', name: '모바일점검' },
  });
  assert.equal(folderRes.status, 200);
  assert.ok(folderRes.json.kinds.includes('모바일점검'));

  const docRes = await invoke(handleRequest, {
    method: 'POST',
    url: '/api/docs',
    headers: { 'content-type': 'application/json' },
    body: { title: 'E2E 테스트 보고서', body: '자동화 검증 본문입니다.', kind: '모바일점검', status: '공유' },
  });
  assert.equal(docRes.status, 200);
  assert.ok(docRes.json.doc && docRes.json.doc.no);

  const docsList = await invoke(handleRequest, { url: '/api/docs' });
  assert.equal(docsList.status, 200);
  assert.ok(docsList.json.docs.some(d => d.no === docRes.json.doc.no && d.kind === '모바일점검'));

  // 4. 홈 대시보드 집계 및 SSE 실시간 이벤트 스트림 연결 검증
  const homeRes = await invoke(handleRequest, { url: '/api/home' });
  assert.equal(homeRes.status, 200);
  assert.ok(homeRes.json.rev);

  const sseRes = await invoke(handleRequest, { url: '/api/events', sse: true });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers['content-type'] || '', /text\/event-stream/);
  assert.match(sseRes.text, /data:/);

  // 5. 운영 상태 진단(/api/health) 및 전체 백업(/api/backup?format=json|md) 검증
  const healthRes = await invoke(handleRequest, { url: '/api/health' });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json.ok, true);
  assert.ok(healthRes.json.rooms >= 2);
  assert.ok(healthRes.json.docs >= 1);

  const jsonBackup = await invoke(handleRequest, { url: '/api/backup?format=json' });
  assert.equal(jsonBackup.status, 200);
  assert.match(jsonBackup.headers['content-disposition'] || '', /seenit-backup-.*\.json/);
  assert.ok(jsonBackup.json.rooms.some(r => r.id === roomId));
  assert.ok(jsonBackup.json.docs.some(d => d.no === docRes.json.doc.no));

  const mdBackup = await invoke(handleRequest, { url: '/api/backup?format=md' });
  assert.equal(mdBackup.status, 200);
  assert.match(mdBackup.headers['content-type'] || '', /text\/markdown/);
  assert.match(mdBackup.text, /E2E 점검방/);
  assert.match(mdBackup.text, /E2E 테스트 보고서/);
});

test('모바일·데스크톱 기능 패리티 및 실시간 협업·백업 DOM/CSS 계약 검증', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public/css/app.css'), 'utf8');
  const docsJs = fs.readFileSync(path.join(ROOT, 'public/js/11-docs.js'), 'utf8');
  const paletteJs = fs.readFileSync(path.join(ROOT, 'public/js/17-palette.js'), 'utf8');

  // 5개 탭 헤더 모두 빠른 이동(Cmd+K) 트리거 보유 확인
  const paletteTriggers = [...html.matchAll(/data-open-palette/g)];
  assert.ok(paletteTriggers.length >= 4, '채팅·문서·조직·코드 헤더에 [data-open-palette] 버튼이 있어야 해요');
  assert.match(html, /id="home-search-btn"/);
  assert.match(paletteJs, /\[data-open-palette\]/);

  // 모바일 하단 5탭 네비게이션 및 문서함 모바일 폴더 생성·2줄 메타 확인
  assert.match(html, /id="mob-nav"/);
  for (const tab of ['home', 'chat', 'docs', 'code', 'org']) {
    assert.match(html, new RegExp(`data-mnav="${tab}"`), `모바일 하단 탭바에 ${tab} 탭이 없어요`);
  }
  assert.match(docsJs, /id="df-add-mob"/);
  assert.match(docsJs, /class="drow-mob-meta"/);

  // 실시간 협업·모바일 손맛·전체 백업·모바일 친구 초대/링크 UI 요소 확인
  assert.match(html, /id="invite-toggle">[^<]*(?:<svg[\s\S]*?<\/svg>)?친구 초대<\/button>/);
  assert.match(html, /id="notif-modal"/);
  assert.match(html, /id="ptr-pill"/);
  assert.match(html, /id="backup-json-btn"/);
  assert.match(html, /id="backup-md-btn"/);
  assert.match(html, /id="ops-health"/);
  assert.match(html, /src="\/js\/18-ux\.js"/);

  // 반응형 브레이크포인트(1100px, 900px, 760px) 핵심 규칙 존재 확인
  assert.match(css, /@media\s*\(max-width:\s*1100px\)/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)/);
  assert.match(css, /@media\s*\(max-width:\s*760px\)/);
  assert.match(css, /\.df-add-mob/);
  assert.match(css, /\.drow-mob-meta/);
  assert.match(css, /\.typing-pill/);
  assert.match(css, /#notif-box/);
  assert.match(css, /\.invite-link-box/);
});
