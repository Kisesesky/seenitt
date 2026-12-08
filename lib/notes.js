// 방 노트: 할 일 · 예약 · 기억
//
// - 할 일: 체크리스트. 누가 맡았는지(담당 AI)도 적을 수 있다.
// - 예약: 정한 시각에 내가 쓴 것처럼 메시지를 보낸다 (예: "@클로드 오늘 할 일 정리해 줘"). 매일·매주 반복 가능.
// - 기억: 방의 AI들이 늘 알고 있어야 할 사실. 내 맥의 AI를 부를 때마다 함께 전달된다.
//
// AI도 답 속에 "[할 일] …", "[기억] …" 줄을 쓰면 자동으로 저장된다.

const crypto = require('crypto');
const store = require('./store');

const id = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();

function ensure(r) {
  r.todos = r.todos || [];
  r.schedules = r.schedules || [];
  r.memories = r.memories || [];
}

// ── 할 일 ──
function addTodo(roomId, text, by = 'me', assignee = null) {
  store.update(roomId, r => {
    ensure(r);
    const t = text.slice(0, 300);
    if (r.todos.some(x => !x.done && x.text === t)) return; // 같은 할 일이 이미 열려 있으면 또 넣지 않음
    r.todos.push({ id: id(), text: t, done: false, by, assignee, createdAt: now() });
  });
}

function updateTodo(roomId, todoId, patch) {
  store.update(roomId, r => {
    ensure(r);
    const t = r.todos.find(x => x.id === todoId);
    if (!t) return;
    if ('done' in patch) { t.done = !!patch.done; t.doneAt = t.done ? now() : null; }
    if (typeof patch.text === 'string' && patch.text.trim()) t.text = patch.text.trim().slice(0, 300);
    if ('assignee' in patch) t.assignee = patch.assignee || null;
  });
}

function removeTodo(roomId, todoId) {
  store.update(roomId, r => { ensure(r); r.todos = r.todos.filter(x => x.id !== todoId); });
}

// ── 기억 ──
function addMemory(roomId, text, by = 'me') {
  store.update(roomId, r => {
    ensure(r);
    if (r.memories.some(m => m.text === text)) return; // 같은 기억은 한 번만
    r.memories.push({ id: id(), text: text.slice(0, 500), by, createdAt: now() });
  });
}

function removeMemory(roomId, memId) {
  store.update(roomId, r => { ensure(r); r.memories = r.memories.filter(x => x.id !== memId); });
}

// AI를 부를 때 덧붙이는 "방 기억"
function memoryNote(room) {
  const list = room.memories || [];
  if (!list.length) return '';
  return '[이 방의 기억 — 늘 참고해 줘]\n' + list.map(m => `- ${m.text}`).join('\n');
}

// AI 답에서 "[할 일] …", "[기억] …" 줄을 찾아 저장한다.
function extractFromReply(roomId, agentId, text) {
  for (const line of String(text).split('\n')) {
    const m = line.trim().match(/^[-*·]?\s*\[(할\s?일|기억)\]\s*(.+)$/);
    if (!m) continue;
    if (m[1].replace(/\s/g, '') === '할일') addTodo(roomId, m[2].trim(), agentId, agentId);
    else addMemory(roomId, m[2].trim(), agentId);
  }
}

// ── 예약 ──
// at: "2026-12-08T09:00" (내 맥 시간), repeat: 'none' | 'daily' | 'weekly'
function addSchedule(roomId, { at, text, repeat }) {
  const when = new Date(at);
  if (isNaN(when)) throw new Error('시간이 올바르지 않아요');
  if (!String(text || '').trim()) throw new Error('보낼 말을 적어 주세요');
  store.update(roomId, r => {
    ensure(r);
    r.schedules.push({
      id: id(),
      text: String(text).trim().slice(0, 1000),
      repeat: ['daily', 'weekly'].includes(repeat) ? repeat : 'none',
      nextAt: when.toISOString(),
      createdAt: now(),
      lastRunAt: null,
    });
  });
}

function removeSchedule(roomId, schId) {
  store.update(roomId, r => { ensure(r); r.schedules = r.schedules.filter(x => x.id !== schId); });
}

// 30초마다 확인해서 때가 된 예약을 보낸다.
function startScheduler(send) {
  const tick = () => {
    for (const room of store.listRooms()) {
      ensure(room);
      const due = room.schedules.filter(s => s.nextAt && Date.parse(s.nextAt) <= Date.now());
      for (const s of due) {
        store.update(room.id, r => {
          const x = r.schedules.find(y => y.id === s.id);
          if (!x) return;
          x.lastRunAt = now();
          if (x.repeat === 'none') {
            x.nextAt = null;
            x.done = true;
          } else {
            const step = x.repeat === 'daily' ? 864e5 : 7 * 864e5;
            let next = Date.parse(x.nextAt) + step;
            while (next <= Date.now()) next += step; // 맥이 꺼져 있던 동안 놓친 건 건너뛴다
            x.nextAt = new Date(next).toISOString();
          }
        });
        try { send(room.id, s.text); } catch (err) { console.error('예약 보내기 실패:', err.message); }
      }
    }
  };
  setInterval(tick, 30000);
  setTimeout(tick, 3000);
}

module.exports = {
  addTodo, updateTodo, removeTodo,
  addMemory, removeMemory, memoryNote, extractFromReply,
  addSchedule, removeSchedule, startScheduler,
};
