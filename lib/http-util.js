// 공통 HTTP · 보안 유틸 (server.js · lib/external.js · lib/access.js · lib/code-api.js 공유)
const crypto = require('crypto');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
};

const CSP_HEADER = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', CSP_HEADER);
}

function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
  return true;
}

// 요청 본문 읽기: 기본 JSON (사진 업로드 경로는 12MB, 나머지 1MB), allowText면 폼/평문도 허용
function readBody(req, { limit, allowText = false } = {}) {
  const max = limit || (/\/(upload|photo)$/.test((req.url || '').split('?')[0]) ? 12e6 : 1e6);
  return new Promise((resolve, reject) => {
    let data = '', tooBig = false;
    req.on('data', c => {
      if (tooBig) return;
      data += c;
      if (data.length > max) {
        tooBig = true;
        data = '';
        if (allowText && typeof req.destroy === 'function') req.destroy();
      }
    });
    req.on('end', () => {
      if (tooBig) {
        const e = new Error(max > 1e6 ? '사진이 너무 커요 (8MB까지)' : '보낸 내용이 너무 길어요');
        e.status = 413;
        return reject(e);
      }
      if (!data) return resolve({});
      try { return resolve(JSON.parse(data)); } catch (e) {
        if (!allowText) return reject(e);
      }
      const form = new URLSearchParams(data);
      if (form.has('text')) return resolve(Object.fromEntries(form));
      resolve({ text: data });
    });
    req.on('error', reject);
  });
}

function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

module.exports = { MIME, CSP_HEADER, applySecurityHeaders, sendJson, readBody, safeEq };
