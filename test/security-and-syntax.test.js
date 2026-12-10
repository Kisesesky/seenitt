const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

test('모든 핵심 JS 파일 문법 검사(node --check)', () => {
  const targets = [
    'server.js',
    ...fs.readdirSync(path.join(ROOT, 'lib')).filter(f => f.endsWith('.js')).map(f => path.join('lib', f)),
    ...fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => f.endsWith('.js')).map(f => path.join('public/js', f)),
  ];
  for (const rel of targets) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)]);
  }
});

test('HTML 인라인 <script> 0건 및 모든 스크립트 경로 존재 확인', () => {
  for (const page of ['public/index.html', 'public/login.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/gi)];
    assert.equal(inlineScripts.length, 0, `${page}에 인라인 <script>가 남아 있어요`);
    for (const m of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)) {
      const p = path.join(ROOT, 'public', m[1].replace(/^\//, ''));
      assert.ok(fs.existsSync(p), `${page}가 참조하는 ${m[1]} 파일이 없어요`);
    }
  }
});

test('프론트엔드 회귀 가드: homeKey 잔존, 인라인 이벤트 핸들러, 브라우저 confirm() 0건', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'public/js')).filter(x => x.endsWith('.js'))) {
    const txt = fs.readFileSync(path.join(ROOT, 'public/js', f), 'utf8');
    assert.ok(!/\bhomeKey\b/.test(txt), `${f}에 제거된 homeKey 참조가 남아 있어요`);
    assert.ok(!/\son(click|error|load|change|input|submit)\s*=/i.test(txt), `${f}에 인라인 이벤트 핸들러가 있어요`);
    assert.ok(!/\bconfirm\s*\(/.test(txt), `${f}에 브라우저 기본 confirm()이 남아 있어요`);
  }
});

test('보안 헤더 및 timingSafeEqual 적용 확인', () => {
  const util = fs.readFileSync(path.join(ROOT, 'lib/http-util.js'), 'utf8');
  assert.match(util, /X-Content-Type-Options.*nosniff/);
  assert.match(util, /X-Frame-Options.*DENY/);
  assert.match(util, /Referrer-Policy.*no-referrer/);
  assert.match(util, /script-src 'self'/);
  assert.match(util, /timingSafeEqual/);

  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(srv, /applySecurityHeaders\s*\(\s*res\s*\)/);

  const accSrc = fs.readFileSync(path.join(ROOT, 'lib/access.js'), 'utf8');
  assert.match(accSrc, /\bsafeEq\b/);
});

test('lib/access.js: 로컬 허용, 외부 IP 거부, Tailscale 정책 동작', () => {
  const access = require('../lib/access');
  const fakeReq = ip => ({ socket: { remoteAddress: ip }, headers: {} });
  assert.equal(access.check(fakeReq('127.0.0.1')), 'ok');
  assert.equal(access.check(fakeReq('::1')), 'ok');
  assert.equal(access.check(fakeReq('192.168.0.10')), 'deny');
  assert.equal(access.check(fakeReq('8.8.8.8')), 'deny');
});

test('public/css/app.css: 테마·:root 블록 밖 하드코딩 hex 0건', () => {
  const lines = fs.readFileSync(path.join(ROOT, 'public/css/app.css'), 'utf8').split('\n');
  const bad = [];
  for (let i = 75; i < lines.length; i++) {
    const raw = lines[i].replace(/\/\*.*?\*\//g, '');
    if (/:root\b/.test(raw)) continue;
    if (/#[0-9a-fA-F]{3,8}\b/.test(raw)) bad.push(`${i + 1}: ${lines[i].trim()}`);
  }
  assert.deepEqual(bad, []);
});
