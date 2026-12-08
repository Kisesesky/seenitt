// AI 서비스별 사용 한도 (5시간 · 주간).
// - GPT(Codex): Codex가 내 맥에 남기는 대화 기록(~/.codex/sessions)의 마지막 사용량 기록을 읽는다.
//   로그인 정보는 건드리지 않는다. Codex를 쓴 뒤에만 갱신된다.
// - 클로드: Claude Code가 답할 때 보내 주는 사용 한도 정보(rate_limit_event, 공식 문서에 있는 형식)를 기억한다.
//   로그인 정보는 건드리지 않는다. 클로드가 한 번 답해야 보이고, 여유가 많을 때는 비율이 빠질 수 있다.
// - 제미나이: 사용량을 읽을 공개된 방법이 없다. 대신 한도에 걸렸을 때 AI가 돌려준 오류 문구에서
//   "언제 풀리는지"만 알아낸다 (server.js의 noteLimitHit).
// 결과: { five: { used, resetsAt } | null, week: {...} | null, asOf?, hit?, error? }

const fs = require('fs');
const os = require('os');
const path = require('path');

const CACHE_MS = 60000;
let cache = null, cachedAt = 0;
const hits = {}; // agentId -> { text, at }  한도 도달 기록

// ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl 중 가장 최근 파일
function newestRollout(dir, depth = 0) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return null; }
  const files = entries.filter(e => e.isFile() && e.name.endsWith('.jsonl')).map(e => path.join(dir, e.name));
  if (files.length) return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  if (depth >= 3) return null;
  for (const d of entries.filter(e => e.isDirectory()).map(e => e.name).sort().reverse()) {
    const f = newestRollout(path.join(dir, d), depth + 1);
    if (f) return f;
  }
  return null;
}

function codexLimits() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const file = newestRollout(path.join(home, 'sessions'));
  if (!file) return { error: '아직 기록이 없어요. GPT를 한 번 부르면 보여요' };
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 400 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch (_) { return { error: '기록을 읽지 못했어요' }; }
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('rate_limits')) continue;
    try {
      const j = JSON.parse(line);
      const rl = j.payload?.rate_limits || j.rate_limits || j.msg?.rate_limits;
      if (!rl) continue;
      const at = Date.parse(j.timestamp) || fs.statSync(file).mtimeMs;
      const win = w => {
        if (!w || typeof w.used_percent !== 'number') return null;
        const resetsAt = w.resets_at ? new Date(w.resets_at * 1000).toISOString()
          : w.resets_in_seconds ? new Date(at + w.resets_in_seconds * 1000).toISOString() : null;
        return { used: Math.round(w.used_percent), resetsAt, minutes: w.window_minutes || null };
      };
      // 보통 primary = 5시간, secondary = 주간
      let five = win(rl.primary), week = win(rl.secondary);
      if (five && five.minutes > 600 && !week) { week = five; five = null; }
      return { five, week, asOf: new Date(at).toISOString() };
    } catch (_) {}
  }
  return { error: '최근 기록에 사용량 정보가 없어요' };
}

// 클로드: Claude Code가 답할 때 함께 보내 주는 사용 한도 정보(rate_limit_event)를 기억해 둔다.
// 공식 형식: { status, resetsAt(초), utilization(0~1), rate_limit_type: 'five_hour' | 'seven_day' | ... }
// 서버를 다시 켜도 남도록 data/limits-cache.json에 저장
const SAVE = path.join(__dirname, '..', 'data', 'limits-cache.json');
let claudeSeen = {}; // five | week -> { used, resetsAt, asOf }
try { claudeSeen = JSON.parse(fs.readFileSync(SAVE, 'utf8')).claude || {}; } catch (_) {}
function noteClaudeLimit(info) {
  const type = info.rate_limit_type || info.rateLimitType;
  const key = type === 'five_hour' ? 'five' : /seven_day/.test(type || '') ? 'week' : null;
  const reset = info.resets_at ?? info.resetsAt;
  const util = info.utilization;
  if (!key) return;
  claudeSeen[key] = {
    used: typeof util === 'number' ? Math.round(util <= 1 ? util * 100 : util) : null,
    resetsAt: reset ? new Date(reset * (reset < 1e12 ? 1000 : 1)).toISOString() : null,
    status: info.status || null,
    asOf: new Date().toISOString(),
  };
  try { fs.writeFileSync(SAVE, JSON.stringify({ claude: claudeSeen })); } catch (_) {}
  if (info.status === 'rejected') hits.claude = { window: key, resets: claudeSeen[key].resetsAt ? new Date(claudeSeen[key].resetsAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) : null, at: new Date().toISOString() };
  cachedAt = 0;
}
// 터미널의 Claude Code 상태줄이 남긴 파일 (tools/claude-limits-hook.sh). 공식 상태줄 정보:
// rate_limits.five_hour / seven_day = { used_percentage(0~100), resets_at(초) }
const STATUS_FILE = path.join(__dirname, '..', 'data', 'claude-statusline.json');
function fromStatusLine() {
  try {
    const st = fs.statSync(STATUS_FILE);
    const rl = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')).rate_limits || {};
    const asOf = new Date(st.mtimeMs).toISOString();
    const win = w => (w && typeof w.used_percentage === 'number'
      ? { used: Math.round(w.used_percentage), resetsAt: w.resets_at ? new Date(w.resets_at * 1000).toISOString() : null, asOf } : null);
    return { five: win(rl.five_hour), week: win(rl.seven_day) };
  } catch (_) { return {}; }
}

function claudeLimits() {
  const fresh = w => (w && (!w.resetsAt || Date.parse(w.resetsAt) > Date.now()) ? w : null);
  // 상태줄 파일과 SeenIt 클로드 답에서 온 정보 중 더 최근 것
  const sl = fromStatusLine();
  const newer = (a, b) => (!a ? b : !b ? a : (Date.parse(a.asOf) >= Date.parse(b.asOf) ? a : b));
  const pick = (a, b) => newer(a && a.used !== null ? a : null, b && b.used !== null ? b : null) || a || b;
  const five = fresh(pick(sl.five, claudeSeen.five)), week = fresh(pick(sl.week, claudeSeen.week));
  const usable = w => (w && w.used !== null ? w : null);
  if (!five && !week) return { error: '클로드가 한 번 답하면 보여요 (터미널 상태줄을 연결하면 바로 보여요)', hit: hitInfo('claude') };
  const asOf = [five, week].filter(Boolean).map(w => w.asOf).sort().pop();
  return {
    five: usable(five), week: usable(week), asOf, hit: hitInfo('claude'),
    ...(!usable(five) && !usable(week) ? { error: '여유가 있을 때는 클로드가 사용 비율을 알려 주지 않아요. 한도에 가까워지면 보여요' } : {}),
  };
}

// AI 답이 한도 오류였으면 기록 (예: "You've hit your 5-hour limit · resets 3:50pm")
function noteLimitHit(agentId, message) {
  const t = String(message || '');
  if (!/limit|한도|quota|rate/i.test(t)) return;
  const week = /week|주간|7-day/i.test(t);
  const reset = (t.match(/resets?\s+([^\n(]+?)(?:\s*\(|$)/i) || [])[1] || null;
  hits[agentId] = { window: week ? 'week' : 'five', resets: reset, at: new Date().toISOString() };
  cachedAt = 0;
}

function hitInfo(agentId) {
  const h = hits[agentId];
  if (!h) return null;
  // 6시간(주간은 7일) 지나면 지운다
  if (Date.now() - Date.parse(h.at) > (h.window === 'week' ? 7 * 864e5 : 6 * 36e5)) { delete hits[agentId]; return null; }
  return h;
}

function getLimits(force = false) {
  if (!force && cache && Date.now() - cachedAt < CACHE_MS) return cache;
  const none = id => ({ error: '사용 한도를 읽을 공개된 방법이 없어요', hit: hitInfo(id) });
  cache = {
    claude: claudeLimits(),
    gpt: { ...codexLimits(), hit: hitInfo('gpt') },
    gemini: none('gemini'),
    checkedAt: new Date().toISOString(),
  };
  cachedAt = Date.now();
  return cache;
}

module.exports = { getLimits, noteLimitHit, noteClaudeLimit };
