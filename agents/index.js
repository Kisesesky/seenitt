// AI 목록. 새 AI는 이 폴더에 파일을 하나 만들고 여기에 등록하면 된다.
// 각 AI 파일은 { id, name, aliases, color, run({ prompt, sessionId, cwd }), check() } 를 내보낸다.

const list = [
  require('./claude'),
  require('./gpt'),
  require('./gemini'),  // 안티그래비티 (agy). 제미나이는 친구 초대로
];

const byId = Object.fromEntries(list.map(a => [a.id, a]));
for (const a of list) { a.baseName = a.name; a.baseAliases = [...(a.aliases || [])]; }

// 부르는 이름(호칭): 대표가 정한 이름으로 바꾼다. 원래 이름은 별칭으로 남아서 @GPT도 계속 통한다.
function setNicknames(map = {}) {
  for (const a of list) {
    const nick = String(map[a.id] || '').trim();
    a.name = nick || a.baseName;
    a.aliases = nick ? [a.baseName, ...a.baseAliases] : [...a.baseAliases];
  }
}

function get(id) {
  return byId[id] || null;
}

// 연결 확인 결과는 1분 동안 기억한다 (매번 프로그램을 실행하지 않도록).
let cached = null;
let cachedAt = 0;

async function checkAll(force = false) {
  if (!force && cached && Date.now() - cachedAt < 60000) return cached;
  cached = await Promise.all(
    list.map(async a => {
      try {
        const detail = await a.check();
        return { id: a.id, name: a.name, ok: true, detail };
      } catch (err) {
        return { id: a.id, name: a.name, ok: false, detail: err.message };
      }
    })
  );
  cachedAt = Date.now();
  return cached;
}

// @뒤 글자가 이 이름을 부른 건지: 이름 그대로이거나, 뒤에 '님·이·가·한테' 같은 말만 붙은 경우.
// "@큐브"는 큐가 아니고, "@과장테스트"는 과장이 아니다.
const TAIL = /^(님|들|이|가|은|는|을|를|에게|한테|께|께서|도|랑|이랑|와|과|의|아|야|에|로|으로|만|까지|부터|처럼|서)*$/;
function nameHit(token, name) {
  const t = String(token || '').toLowerCase(), n = String(name || '').toLowerCase();
  return !!n && t.startsWith(n) && TAIL.test(t.slice(n.length).replace(/[^\w가-힣]+$/, ''));
}
const mentionTokens = text => [...String(text || '').matchAll(/(^|[^\w@])@([^\s@]+)/g)].map(m => m[2]);

// "@클로드 @GPT" 처럼 부른 AI 찾기. "@모두"는 방의 모든 AI (allowAll이 false면 무시).
function mentioned(text, roomAgents, { allowAll = true } = {}) {
  const toks = mentionTokens(text);
  if (allowAll && toks.some(t => nameHit(t, '모두') || nameHit(t, 'all') || nameHit(t, 'everyone'))) return [...roomAgents];
  return roomAgents.filter(id => {
    const a = get(id);
    // 긴 이름부터 맞춰 본다 (호칭과 원래 이름 둘 다)
    return a && [a.name, ...(a.aliases || [])].sort((x, y) => y.length - x.length).some(n => toks.some(t => nameHit(t, n)));
  });
}

module.exports = { list, get, checkAll, mentioned, nameHit, mentionTokens, setNicknames };
