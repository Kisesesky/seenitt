// AI 목록. 새 AI는 이 폴더에 파일을 하나 만들고 여기에 등록하면 된다.
// 각 AI 파일은 { id, name, aliases, color, run({ prompt, sessionId, cwd }), check() } 를 내보낸다.

const list = [
  require('./claude'),
  require('./gpt'),
  require('./gemini'),  // 안티그래비티 (agy). 제미나이는 친구 초대로
];

const byId = Object.fromEntries(list.map(a => [a.id, a]));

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

// "@클로드 @GPT" 처럼 부른 AI 찾기. "@모두"는 방의 모든 AI.
function mentioned(text, roomAgents) {
  const lower = text.toLowerCase();
  if (/@(모두|all|everyone)/i.test(text)) return [...roomAgents];
  return roomAgents.filter(id => {
    const a = get(id);
    return a && [a.name, ...(a.aliases || [])].some(n => lower.includes('@' + n.toLowerCase()));
  });
}

module.exports = { list, get, checkAll, mentioned };
