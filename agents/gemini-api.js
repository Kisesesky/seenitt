// 제미나이 (API) — 구글 Gemini API로 대화만 하는 AI. 파일 작업은 하지 않는다.
// API 키는 설정 › AI 연결에서 넣고, 맥의 data/store.json에만 저장된다.
// 대화 기억: API는 대화를 기억하지 않아서, 방마다 주고받은 내용을 data/gemini-api/<세션>.json에 저장해 매번 같이 보낸다.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('../lib/store');
const { persona } = require('./persona');

const NAME = '제미나이';
const DEFAULT_MODEL = 'gemini-3.6-flash'; // 대화용: 가볍고 빠른 Flash
// 고른 모델이 붐비거나(503) 너무 늦으면 차례로 바꿔서 다시 시도한다
const FALLBACKS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const TRY_TIMEOUT = 60000;
const DIR = path.join(__dirname, '..', 'data', 'gemini-api');
const KEEP_TURNS = 40; // 기억할 최근 주고받기 수 (너무 길면 비용·속도가 늘어남)

function conf() {
  const s = store.getSettings();
  return { key: s.geminiKey || process.env.GEMINI_API_KEY || '', model: s.geminiModel || DEFAULT_MODEL };
}

function loadHistory(id) {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8')); } catch (_) { return []; }
}
function saveHistory(id, contents) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify(contents.slice(-KEEP_TURNS * 2)));
}

// 오늘 요청 수 (API는 남은 한도를 알려 주지 않아서 SeenIt이 직접 센다)
function countToday(usage) {
  const day = new Date().toLocaleDateString('sv-SE');
  const s = store.getSettings();
  const c = s.geminiCount && s.geminiCount.day === day ? s.geminiCount : { day, requests: 0, tokens: 0 };
  c.requests += 1;
  c.tokens += (usage.input || 0) + (usage.output || 0);
  store.setSettings({ geminiCount: c });
}

function apiError(status, body) {
  const msg = body && body.error && body.error.message ? body.error.message : '';
  if (status === 400 && /API key/i.test(msg)) return 'API 키가 맞지 않아요. 설정 › AI 연결에서 다시 넣어 주세요.';
  if (status === 403) return 'API 키에 권한이 없어요. Google AI Studio에서 키를 확인해 주세요.';
  if (status === 404) return '모델 이름을 찾지 못했어요. 설정 › AI 연결에서 모델을 바꿔 주세요.';
  if (status === 503) return '제미나이 서버가 지금 붐벼요 (503)';
  if (status === 429) return '제미나이 API 한도에 걸렸어요 (분당·하루 요청 수). 잠시 뒤 다시 불러 주세요.';
  return `제미나이 API 오류 (${status})${msg ? ': ' + msg.slice(0, 160) : ''}`;
}

// 인터넷 연결 문제는 알아듣기 쉬운 말로
async function call(url, opts) {
  try { return await fetch(url, opts); }
  catch (err) { throw new Error(err.name === 'TimeoutError' ? '제미나이 API가 너무 오래 답하지 않았어요.' : '구글 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'); }
}

async function run({ prompt, sessionId, images = [] }) {
  const { key, model } = conf();
  if (!key) throw new Error('제미나이 API 키가 없어요. 설정 › AI 연결에서 넣어 주세요.');
  const id = sessionId || crypto.randomBytes(6).toString('hex');
  const history = loadHistory(id);
  const parts = [{ text: prompt }];
  for (const f of images.slice(0, 4)) {
    try {
      const ext = path.extname(f).slice(1).toLowerCase();
      parts.push({ inline_data: { mime_type: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg', data: fs.readFileSync(f).toString('base64') } });
    } catch (_) {}
  }
  const contents = [...history, { role: 'user', parts }];
  const payload = JSON.stringify({
    system_instruction: { parts: [{ text: persona(NAME) }] },
    contents,
    generationConfig: { thinkingConfig: { thinkingLevel: 'low' } }, // 대화는 깊게 생각할 필요가 적어서 빠르게
  });
  // 고른 모델 → 대체 모델 순서로. 붐빔(503)·과부하(429 중 일시적)·시간 초과일 때만 다음으로 넘어간다
  const order = [model, ...FALLBACKS.filter(m => m !== model)];
  let body = null, lastErr = null;
  for (const [i, m] of order.entries()) {
    if (i) await new Promise(r => setTimeout(r, 1500));
    let res;
    try {
      res = await call(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: payload, signal: AbortSignal.timeout(TRY_TIMEOUT),
      });
    } catch (err) { lastErr = err; if (/오래/.test(err.message)) continue; throw err; }
    body = null;
    try { body = await res.json(); } catch (_) {}
    if (res.ok) { if (m !== model) console.log(`[제미나이] ${model}이 붐벼서 ${m}로 답했어요`); lastErr = null; break; }
    lastErr = new Error(apiError(res.status, body));
    if (![500, 503, 504].includes(res.status) && !(res.status === 404 && i === 0)) throw lastErr;
  }
  if (lastErr) throw new Error(`${lastErr.message} (다른 모델로도 시도했어요. 잠시 뒤 다시 불러 주세요)`);
  const cand = body && body.candidates && body.candidates[0];
  const text = cand && cand.content && (cand.content.parts || []).map(p => p.text || '').join('').trim();
  if (!text) throw new Error(cand && cand.finishReason === 'SAFETY' ? '제미나이가 안전 정책 때문에 답하지 않았어요.' : '제미나이가 빈 답을 보냈어요.');
  // 기록에는 사진 대신 글만 남긴다 (파일이 너무 커지지 않게)
  saveHistory(id, [...history, { role: 'user', parts: [{ text: prompt }] }, { role: 'model', parts: [{ text }] }]);
  const u = body.usageMetadata || {};
  const usage = { input: u.promptTokenCount || 0, output: u.candidatesTokenCount || 0 };
  countToday(usage);
  return { text, sessionId: id, usage };
}

// 연결 확인: 키가 있으면 모델 정보를 한 번 조회해 본다
async function check() {
  const { key, model } = conf();
  if (!key) throw new Error('API 키가 없어요 (설정 › AI 연결)');
  const res = await call(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, {
    headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) { let b = null; try { b = await res.json(); } catch (_) {} throw new Error(apiError(res.status, b)); }
  return `API · ${model}`;
}

module.exports = { id: 'gemini-api', name: NAME, aliases: ['제미나이', '제미니', 'gemini', 'Gemini'], color: 4, run, check, api: true };
