// 휴대폰 접속 관리.
// - 내 맥(127.0.0.1)에서 오는 요청은 그대로 통과.
// - Tailscale 주소(100.64.0.0/10)에서 오는 요청만, "휴대폰 접속"이 켜져 있고
//   6자리 PIN으로 로그인했을 때 통과. 그 밖의 주소(공유기 안 다른 기기 등)는 전부 거절.

const crypto = require('crypto');
const os = require('os');
const store = require('./store');

const COOKIE = 'ac_session';
const SESSION_DAYS = 90;
// PIN 실패는 기기(IP)마다 따로 센다: 한 기기가 잠겨도 다른 기기는 로그인할 수 있게
const fails = new Map(); // ip → { count, until, at }

function ipOf(req) {
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function isLocal(req) {
  const ip = ipOf(req);
  return ip === '127.0.0.1' || ip === '::1';
}

function isTailscale(ip) {
  const m = ip.match(/^100\.(\d+)\./);
  if (m && Number(m[1]) >= 64 && Number(m[1]) <= 127) return true;
  return ip.toLowerCase().startsWith('fd7a:115c:a1e0:');
}

// 이 맥의 Tailscale 주소들 (휴대폰에서 열 주소)
function tailscaleAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && isTailscale(a.address)) out.push(a.address);
    }
  }
  return out;
}

function settings() {
  const s = store.getSettings();
  return { on: !!s.phoneOn, pin: s.pin || null, sessions: s.sessions || [] };
}

function newPin() {
  return String(crypto.randomInt(0, 1e6)).padStart(6, '0');
}

function setPhone(on) {
  const s = settings();
  store.setSettings({ phoneOn: !!on, pin: s.pin || newPin() });
}

// PIN을 새로 만들면 기존 휴대폰 로그인은 모두 풀린다.
function regeneratePin() {
  store.setSettings({ pin: newPin(), sessions: [] });
}

function cookieValue(req) {
  const m = String(req.headers.cookie || '').match(new RegExp(`${COOKIE}=([\\w-]+)`));
  return m ? m[1] : null;
}

function hash(v) {
  return crypto.createHash('sha256').update(v).digest('hex');
}

function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

// 요청을 통과시킬지 판단: 'ok' | 'login' (로그인 필요) | 'off' (휴대폰 접속 꺼짐) | 'deny'
function check(req) {
  if (isLocal(req)) return 'ok';
  if (!isTailscale(ipOf(req))) return 'deny';
  const s = settings();
  if (!s.on) return 'off';
  const c = cookieValue(req);
  const now = Date.now();
  const h = c ? hash(c) : '';
  if (c && s.sessions.some(x => safeEq(x.hash, h) && x.expires > now)) return 'ok';
  return 'login';
}

// PIN 확인 → 성공하면 쿠키 값 반환. 5번 틀리면 10분 잠금.
function login(pin, ip = '') {
  const now = Date.now();
  for (const [k, v] of fails) if (v.until < now && now - v.at > 30 * 60000) fails.delete(k); // 오래된 기록 정리
  const f = fails.get(ip) || { count: 0, until: 0, at: now };
  if (f.until > now) return { error: `PIN을 여러 번 틀려서 ${Math.ceil((f.until - now) / 60000)}분 동안 잠겼어요.` };
  const s = settings();
  if (!s.on) return { error: '휴대폰 접속이 꺼져 있어요. 맥에서 켜 주세요.' };
  if (!s.pin || !safeEq(pin, s.pin)) {
    f.count += 1;
    f.at = now;
    if (f.count >= 5) {
      f.until = now + 10 * 60000;
      f.count = 0;
    }
    fails.set(ip, f);
    return { error: 'PIN이 맞지 않아요.' };
  }
  fails.delete(ip);
  const token = crypto.randomBytes(24).toString('base64url');
  const sessions = s.sessions.filter(x => x.expires > now);
  sessions.push({ hash: hash(token), expires: now + SESSION_DAYS * 864e5 });
  store.setSettings({ sessions });
  return { cookie: `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}` };
}

function info(port) {
  const s = settings();
  return {
    on: s.on,
    pin: s.pin,
    urls: tailscaleAddresses().map(ip => `http://${ip}:${port}`),
    devices: s.sessions.filter(x => x.expires > Date.now()).length,
  };
}

module.exports = { check, login, setPhone, regeneratePin, info, isLocal, ipOf };
