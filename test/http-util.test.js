const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { sendJson, readBody, safeEq, applySecurityHeaders } = require('../lib/http-util');

test('lib/http-util.js: safeEq 상수 시간 비교', () => {
  assert.equal(safeEq('123456', '123456'), true);
  assert.equal(safeEq('123456', '123457'), false);
  assert.equal(safeEq('123456', '12345'), false);
  assert.equal(safeEq('', ''), true);
});

test('lib/http-util.js: applySecurityHeaders 및 sendJson', () => {
  const headers = {};
  let head = null;
  let body = '';
  const res = {
    setHeader(k, v) { headers[k] = v; },
    writeHead(code, h) { head = { code, h }; },
    end(s) { body = s; },
  };
  applySecurityHeaders(res);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(headers['Content-Security-Policy'], /script-src 'self'/);

  sendJson(res, 200, { ok: true });
  assert.equal(head.code, 200);
  assert.equal(body, '{"ok":true}');
});

test('lib/http-util.js: readBody JSON, allowText 폴백, 크기 초과 413', async () => {
  const mkReq = (chunks, url = '/api/test') => {
    const req = new EventEmitter();
    req.url = url;
    setImmediate(() => {
      for (const c of chunks) req.emit('data', c);
      req.emit('end');
    });
    return req;
  };

  assert.deepEqual(await readBody(mkReq(['{"a":1}'])), { a: 1 });
  assert.deepEqual(await readBody(mkReq(['text=hello']), { allowText: true }), { text: 'hello' });
  assert.deepEqual(await readBody(mkReq(['plain line']), { allowText: true }), { text: 'plain line' });
  await assert.rejects(() => readBody(mkReq(['x'.repeat(100)]), { limit: 50 }), err => err.status === 413);
});
