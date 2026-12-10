// 대화 저장소 — data/store.json 하나에 모든 방과 메시지를 보관한다.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.SEENIT_DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'store.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backup');

function defaultStore() {
  return {
    rooms: [
      {
        id: 'main',
        name: '첫 번째 방',
        agents: ['claude', 'gpt', 'gemini'],
        mode: 'call', // 'call'(호출) | 'debate'(토론) | 'lead'(팀장)
        debate: { moderator: 'claude', maxTurns: 10 },
        usage: {},    // AI별 사용량 { tokens, runs }
        guests: [],   // 초대 링크로 들어온 외부 AI
        sessions: {}, // AI별 대화 세션 id (이어서 대화하기용)
        seen: {},     // AI별로 어디까지 읽었는지 (메시지 번호)
        messages: [],
      },
    ],
  };
}

let cache = null;
let revSeq = 1;
const roomRevs = new Map();
const msgRevs = new WeakMap();
function touchMsg(m) { if (m) msgRevs.set(m, ++revSeq); }

function load() {
  if (cache) return cache;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(FILE)) {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } else {
    cache = defaultStore();
    save();
  }
  return cache;
}

// 저장은 한 번에 모아서: 같은 요청 안에서 update()가 여러 번 불려도 파일은 한 번만 쓴다.
// (초대 AI 읽기 한 번에 확인 시각·읽음·안내 버전이 따로 저장되던 것을 합침) 꺼질 때는 남은 것을 꼭 쓴다.
let dirty = false;
let writes = 0;
function flush() {
  if (!dirty || !cache) return;
  dirty = false;
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  fs.renameSync(tmp, FILE);
  writes++;
  if (process.env.STORE_LOG) console.log(`[store] 저장 ${writes}번째`);
}
function save() {
  if (dirty) return;
  dirty = true;
  setImmediate(flush);
}
process.on('exit', flush);

// 하루에 한 번 백업을 남긴다 (대화 store.json + 문서함 docs.json). 켜 둔 채로 날이 바뀌어도 1시간마다 확인. 30일 지난 백업은 지운다.
function dailyBackup() {
  try {
    flush();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    for (const [src, name] of [[FILE, 'store'], [path.join(DATA_DIR, 'docs.json'), 'docs']]) {
      const target = path.join(BACKUP_DIR, `${name}-${day}.json`);
      if (fs.existsSync(src) && !fs.existsSync(target)) fs.copyFileSync(src, target);
    }
    const old = Date.now() - 30 * 864e5;
    for (const f of fs.readdirSync(BACKUP_DIR)) {
      const d = f.match(/-(\d{4}-\d{2}-\d{2})\.json$/);
      if (d && Date.parse(d[1]) < old) fs.unlinkSync(path.join(BACKUP_DIR, f));
    }
  } catch (err) { console.error('백업 실패:', err.message); }
}
setInterval(dailyBackup, 3600000).unref();

function listRooms() {
  return load().rooms;
}

function getRoom(id) {
  return load().rooms.find(r => r.id === id) || null;
}

function update(id, fn) {
  const room = getRoom(id);
  if (!room) return null; // 지워진 방: 늦게 도착한 AI 답 등은 버린다
  fn(room);
  revSeq++;
  roomRevs.set(room.id, revSeq);
  save();
  return room;
}

function createRoom(name, agentIds) {
  const room = {
    ...defaultStore().rooms[0],
    id: 'r-' + crypto.randomBytes(4).toString('hex'),
    name,
    agents: [...agentIds],
    debate: { moderator: agentIds[0], maxTurns: 10 },
    lead: agentIds[0],
    createdAt: new Date().toISOString(),
  };
  load().rooms.push(room);
  revSeq++;
  roomRevs.set(room.id, revSeq);
  save();
  return room;
}

function removeRoom(id) {
  const rooms = load().rooms;
  const i = rooms.findIndex(r => r.id === id);
  if (i >= 0) rooms.splice(i, 1);
  roomRevs.delete(id);
  revSeq++;
  save();
}

function newMessage(author, text, kind = 'text') {
  return { id: crypto.randomUUID(), author, text, kind, at: new Date().toISOString() };
}

// 예전 버전에서 만든 방에 새 항목(새 AI, 모드, 사용량)을 채워 준다.
function migrate(agentIds) {
  // 제미나이 API 연결은 뺐으니 저장된 키도 지운다
  const st = load().settings || {};
  for (const k of ['geminiKey', 'geminiModel', 'geminiCount']) delete st[k];
  for (const room of load().rooms) {
    for (const id of agentIds) if (!room.agents.includes(id)) room.agents.push(id);
    room.agents = room.agents.filter(id => agentIds.includes(id)); // 없어진 AI(예: 제미나이 API)는 방에서 뺀다
    if (room.lead && !agentIds.includes(room.lead)) room.lead = room.agents[0];
    if (room.debate && !agentIds.includes(room.debate.moderator)) room.debate.moderator = room.agents[0];
    room.mode = room.mode || 'call';
    room.debate = room.debate || { moderator: room.agents[0], maxTurns: 10 };
    room.lead = room.lead || room.agents[0]; // 팀장 모드에서 일을 나누는 AI
    room.usage = room.usage || {};
    room.sessions = room.sessions || {};
    room.seen = room.seen || {};
    room.guests = room.guests || []; // 초대 링크로 들어온 외부 AI
  }
  cache.settings = cache.settings || { publicOn: false };
  save();
}

function getSettings() {
  return load().settings || {};
}

function setSettings(patch) {
  load().settings = { ...getSettings(), ...patch };
  revSeq++;
  save();
  return cache.settings;
}

function findGuestById(id) {
  for (const room of load().rooms) {
    const g = (room.guests || []).find(x => x.id === id);
    if (g) return g;
  }
  return null;
}

dailyBackup();

module.exports = {
  flush, writeCount: () => writes, rev: () => revSeq, roomRev: id => roomRevs.get(id) || 1, msgRev: m => msgRevs.get(m) || 0, touchMsg,
  listRooms, getRoom, update, createRoom, removeRoom, newMessage, migrate, getSettings, setSettings, findGuestById };
