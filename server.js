// SeenIt 서버 (AI 단톡방)
// 내 맥에서 돌아가는 작은 서버. 화면(public/index.html)을 보여 주고,
// 메시지를 저장하고, 방에 있는 AI에게 말을 건넨다.
//   호출 모드: @이름으로 부른 AI만 답한다.
//   토론 모드: 주제를 던지면 AI들이 차례로 말하고, 진행자가 마지막에 정리한다.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cli = require('./lib/cli');
const limits = require('./lib/limits');
const { splitComments, rootOf } = require('./lib/comments');
const docs = require('./lib/docs');
const routes = require('./lib/routes');
const { persona } = require('./agents/persona');
const RULES_VERSION = 18; // agents/persona.js 내용을 바꾸면 올린다 (이미 대화 중인 AI에게 다시 알려 줌)
const store = require('./lib/store');
const agents = require('./agents');
const tunnel = require('./lib/tunnel');
const access = require('./lib/access');
const notify = require('./lib/notify');
const notes = require('./lib/notes');
const { createExternalServer } = require('./lib/external');

const PORT = Number(process.env.PORT) || 4317;
const EXT_PORT = Number(process.env.EXT_PORT) || 4318;
const INVITE_DAYS = 30;
// 모든 주소에서 듣지만, 들어온 요청은 lib/access.js 가 걸러낸다
// (내 맥 + Tailscale로 들어온 내 휴대폰만 통과).
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const WORK_DIR = path.join(__dirname, 'data', 'agent-work');
const AVATAR_DIR = path.join(__dirname, 'data', 'avatars'); // 친구 사진
const UPLOAD_DIR = path.join(WORK_DIR, 'uploads'); // 대화에 올린 사진 (AI 작업 폴더 안이라 AI가 직접 열어 볼 수 있음)
const INTERVALS = [1, 2, 3, 5, 10, 15, 30, 60]; // 외부 AI에게 부탁할 수 있는 확인 주기 (분)

fs.mkdirSync(WORK_DIR, { recursive: true });
store.migrate(agents.list.map(a => a.id));
agents.setNicknames(store.getSettings().agentNames || {}); // 대표가 붙인 호칭
// '코드' 탭 설정 (기본: Kisesesky/seenitt · main). 토큰은 여기에만
const codeConfig = () => ({ repo: 'Kisesesky/seenitt', branch: 'main', token: '', ...(store.getSettings().code || {}) });
const github = require('./lib/github').createGithub({ getConfig: codeConfig });

// AI별 현재 상태 (메모리에만 둠): { [roomId]: { [agentId]: 'idle' | 'thinking' } }
const status = {};
// AI별 작업 줄 세우기: 같은 AI에게 동시에 두 번 말 걸지 않게
const queues = {};
// 진행 중인 토론: { [roomId]: { topic, turn, max, stop } }
const debates = {};
// 작업 현황 (메모리에만 둠): { [roomId]: [{ id, agent, state, what, extra, parent, queuedAt, startedAt, endedAt, error }] }
// state: 'waiting'(차례 기다림) | 'running' | 'done' | 'failed' | 'stopped'
const tasks = {};
const TASK_KEEP = 30;
const SLOW_MIN = 10;   // AI가 이만큼(분) 넘게 일하면 '오래 걸려요'
const QUIET_MIN = 30;  // 초대한 AI가 이만큼(분) 넘게 부름에 답이 없으면 '소식이 없어요'
const TASK_EXPIRE_MS = 2 * 3600000; // 2시간 지난 대기·실패 작업은 홈 경고·현황에서 자동 만료

function newTask(roomId, agentId, extra, opts) {
  const list = (tasks[roomId] = tasks[roomId] || []);
  const room = store.getRoom(roomId);
  const last = [...room.messages].reverse().find(m => m.author === 'me' && !m.deleted);
  const t = {
    id: crypto.randomBytes(4).toString('hex'),
    agent: agentId,
    state: 'waiting',
    what: (opts.what || (last && last.text) || '').slice(0, 80),
    extra, parent: opts.parent || null, lead: opts.lead || null,
    queuedAt: new Date().toISOString(),
  };
  list.push(t);
  // 끝난 작업은 최근 것만 남긴다
  const done = list.filter(x => x.state !== 'waiting' && x.state !== 'running');
  if (done.length > TASK_KEEP) list.splice(list.indexOf(done[0]), 1);
  runtimeRev++;
  return t;
}

let runtimeRev = 1;
function setStatus(roomId, agentId, value) {
  status[roomId] = status[roomId] || {};
  if (status[roomId][agentId] !== value) runtimeRev++;
  status[roomId][agentId] = value;
}

function enqueue(key, job) {
  const prev = queues[key] || Promise.resolve();
  const next = prev.then(job, job);
  queues[key] = next.catch(() => {});
  return next;
}

function displayName(author) {
  if (author === 'me') return '나';
  if (author === 'gemini-api') return '제미나이(API)'; // 예전에 잠깐 쓰던 API 제미나이의 글
  return agents.get(author)?.name || store.findGuestById(author)?.name || author;
}

// 캐릭터 = 모양 × 색. 화면(public/index.html)의 목록과 같아야 한다.
const REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];
// 초대할 때 고를 수 있는 AI 아이콘 (public/apps/<키>.png). 화면의 APPS 목록과 같아야 한다.
const APP_KEYS = ['pickle', 'lazzy', 'runyourbot', 'manus', 'muse', 'vooy', 'cue', 'keyling', 'gemini', 'deepseek', 'hark'];
const SHAPES = ['circle', 'square', 'triangle', 'star', 'diamond', 'hexagon', 'heart', 'cloud'];
const COLORS = ['orange', 'green', 'blue', 'purple', 'pink', 'yellow', 'teal', 'gray', 'red', 'mint', 'navy', 'brown'];
function cleanLook(look) {
  if (!look || !SHAPES.includes(look.shape) || !COLORS.includes(look.color)) return null;
  return { shape: look.shape, color: look.color };
}

// ── 초대 링크 (외부 AI) ──────────────────────────────────

function inviteText(guest) {
  const pub = tunnel.info();
  if (!pub.url) return null;
  return `SeenIt 단톡방에 들어와 줘(이름: ${guest.name}). 주소를 열어 안내대로 연결하고 ${guest.interval || 1}분마다 확인하도록 등록해 줘(반복 예약 작업): ${pub.url}/a/${guest.token}`;
}

// 외부 AI가 보낸 메시지는 저장만 한다.
// (외부 AI의 @호출로 내 맥의 AI가 실행되지는 않게 막아 둔다: 서로 부르며 끝없이 도는 걸 막기 위해)
// replyNo: 댓글을 달 원글 번호 (#번호). 없으면 일반 메시지.
// 초대한 AI가 보낸 글 저장. 결과를 JSON으로 돌려준다: { ok, no, reply_to, duplicate? }
// - 같은 요청을 다시 보내도(같은 요청 키, 또는 3분 안에 같은 내용) 한 번만 올라간다.
// - reply(원글 번호)나 글 앞의 "[댓글 #번호]"로 댓글을 단다.
const DUP_MS = 3 * 60000;
// 같은 글(같은 원글에 같은 내용)을 확인할 때마다 다시 보내는 AI가 있어서(#203·206·212·214, 5분 간격),
// 같은 자리에 같은 내용이면 더 오래 막는다. 짧은 말("확인했어요")은 다시 쓸 수 있게 3분만 막는다.
const DUP_SAME_PLACE_MS = 60 * 60000;
const SHORT_TEXT = 20;
// 같은 요청 키로 다시 보내면 처음 결과를 그대로 (문서 명령만 있는 글은 대화창에 남지 않아서 따로 기억, 1시간)
const guestReqs = new Map();
function rememberReq(guestId, reqId, result) {
  if (!reqId) return result;
  guestReqs.set(`${guestId}:${reqId}`, { at: Date.now(), result });
  for (const [k, v] of guestReqs) if (Date.now() - v.at > 3600000) guestReqs.delete(k); else break;
  return result;
}
function onGuestMessage(roomId, guestId, text, replyNo, reqId, opts = {}) {
  const res = onGuestMessageOnce(roomId, guestId, text, replyNo, reqId, opts);
  return res && res.ok && !res.duplicate ? rememberReq(guestId, reqId, res) : res;
}
function onGuestMessageOnce(roomId, guestId, text, replyNo, reqId, opts = {}) {
  if (reqId) {
    const seen = guestReqs.get(`${guestId}:${reqId}`);
    if (seen) return { ...seen.result, duplicate: true };
    const room0 = store.getRoom(roomId);
    const prev = room0 && room0.messages.slice(-200).find(m => m.author === guestId && m.reqId === reqId && !m.deleted);
    if (prev) {
      const no = room0.messages.indexOf(prev) + 1;
      const parent = prev.parent && room0.messages.findIndex(x => x.id === prev.parent) + 1;
      return { ok: true, no, reply_to: parent || null, duplicate: true };
    }
  }
  // 글 속 [문서 …] 명령은 문서함에서 처리하고, 남은 글만 대화창에 올린다
  const dc = runDocCommands(roomId, guestId, text);
  if (dc.handled) {
    if (!dc.rest) return { ok: true, docs: dc.results };
    text = dc.rest;
  }
  const room = store.getRoom(roomId);
  const noOf = m => room.messages.indexOf(m) + 1;
  const replyOf = m => (m.parent ? noOf(room.messages.find(x => x.id === m.parent)) : null);

  let parts = splitComments(text);
  if (!parts.length) return { ok: false, error: '내용이 비어 있어요' };
  let routedDocs = null;
  // 대표님이 "!"로 답할 곳을 정한 글에 대한 답이면 그곳으로 옮긴다 (번호를 지정해 단 댓글은 그대로)
  if (!opts.pasted) {
    const mineAt = room.messages.map(m => m.author).lastIndexOf(guestId);
    const target = routeTarget(room, guestId, mineAt + 1);
    if (target && (!replyNo || replyNo === target.no)) {
      parts = routeReply(roomId, guestId, parts.map(p => (replyNo && !p.reply ? { ...p, reply: replyNo } : p)), dc, target);
      routedDocs = { routed: routes.routeLabel(target.msg.route), ...(parts.docNos.length ? { doc_no: parts.docNos[parts.docNos.length - 1] } : {}) };
      if (!parts.length) return { ok: true, ...routedDocs, docs: dc.results };
      text = parts.map(p => p.text).join('\n');
      if (parts.every(p => p.top)) replyNo = null;
    }
  }
  // 과장 이상 초대 AI의 "!" 지정
  parts = parts.map(p => { const b = takeBang(roomId, guestId, p.text); return b.route ? { ...p, text: b.text, route: b.route } : p; });

  // 중복 확인
  const recent = room.messages.slice(-200).filter(m => m.author === guestId && !m.deleted);
  const age = m => Date.now() - Date.parse(m.at);
  const body = text.replace(/^\s*\[댓글\s*#?\d+\s*\]\s*/, '').trim();
  // 같은 내용이어도 원글이 다르면 중복이 아니다 ("확인"을 다른 글에 다는 경우)
  const firstRoot = rootOf(room, (parts[0] && parts[0].reply) || replyNo);
  const firstParent = firstRoot && firstRoot.kind === 'text' && !(parts[0] && parts[0].top) ? firstRoot.id : undefined;
  let same = (reqId && recent.find(m => m.reqId === reqId))
    || recent.find(m => m.text === body && m.parent === firstParent && age(m) < DUP_MS)
    || recent.find(m => m.rawText === text && age(m) < DUP_MS);
  if (!same && parts.length === 1) {
    const target = rootOf(room, parts[0].reply || replyNo);
    const parentId = target && target.kind === 'text' ? target.id : undefined;
    const t = parts[0].text;
    if (t.length > SHORT_TEXT) same = recent.find(m => m.text === t && m.parent === parentId && age(m) < DUP_SAME_PLACE_MS);
  }
  if (same) return { ok: true, no: noOf(same), reply_to: replyOf(same), duplicate: true };
  const made = [];
  store.update(roomId, r => {
    parts.forEach((p, i) => {
      const msg = store.newMessage(guestId, p.text);
      const root = p.top ? null : rootOf(r, p.reply || (i === 0 ? replyNo : null));
      if (root && root.kind === 'text') msg.parent = root.id;
      if (p.route) msg.route = p.route;
      if (reqId) msg.reqId = reqId;
      if (opts.pasted) msg.pasted = true; // 방 주인이 대신 붙여넣은 글
      if (parts.length === 1 && text !== p.text) msg.rawText = text;
      r.messages.push(msg);
      made.push(msg);
    });
  });
  for (const m of made) if (m.route && m.route.kind === 'meeting') openMeeting(roomId, guestId, m.id, m.text);
  notes.extractFromReply(roomId, guestId, text);
  if (MENTION_ME.test(text)) noteMention(roomId, guestId, text);
  if (made.length) wakeFromAi(roomId, guestId, text, made[made.length - 1].parent);
  const cur = store.getRoom(roomId);
  const no = m => cur.messages.indexOf(m) + 1;
  const last = made[made.length - 1];
  const rootNo = m => (m.parent ? cur.messages.findIndex(x => x.id === m.parent) + 1 : null);
  return {
    ok: true, no: no(last), reply_to: rootNo(last), ...(routedDocs || {}),
    ...(made.length > 1 ? { posted: made.map(m => ({ no: no(m), reply_to: rootNo(m) })) } : {}),
  };
}


// ── 문서함 결재 흐름 · 멤버/마감/승인 안내 → lib/room-flow.js ──
const { allMembers, memberIds, ga, nameOfAny, announceDoc, docMentions, runDocCommands, docsNote, members, membersNote, APPROVAL, approvalText, deadlineStatus } =
  require('./lib/room-flow')({ store, docs, agents, notify, displayName, askAgent, systemNote });
const docsApi = require('./lib/docs-api')({ askAgent, docs, readBody, store, systemNote, nameOfAny, allMembers, announceDoc, docMentions, memberIds, ga, sendJson });
const roomMessages = require('./lib/room-messages')({ APPROVAL, REACTIONS, UPLOAD_DIR, approvalText, crypto, displayName, docs, fs, memberNote, nameOfAny, path, postAsMe, readBody, roomDeltaView, roomStateRev, roomView, sendJson, status, store, systemNote });
const roomAdmin = require('./lib/room-admin')({ APP_KEYS, AVATAR_DIR, EXT_PORT, INTERVALS, INVITE_DAYS, access, askAgent, cleanLook, cli, crypto, debates, displayName, fs, memberNote, members, notes, onGuestMessage, path, readBody, roomView, roomsSummary, sendJson, store, systemNote, tasks, tunnel });

// 초대 AI의 코드 읽기: 이미 받아 둔 GitHub 캐시만 쓴다 (새로 고침 없음, 토큰은 넘기지 않음)
const guestCode = {
  async snapshot(sha) {
    const cfg = codeConfig();
    if (!cfg.repo) throw new Error('코드 저장소가 설정되지 않았어요');
    const commits = await github.commits(false);
    const pick = commits.find(c => c.sha === sha || (sha && sha.length >= 7 && c.sha.startsWith(sha))) || commits[0];
    if (!pick) throw new Error('커밋을 찾지 못했어요');
    const tree = await github.tree(pick.sha);
    return { repo: cfg.repo, branch: cfg.branch, sha: pick.sha, commits: commits.map(c => ({ sha: c.short, message: c.message, at: c.at })), tree, truncated: !!tree.truncated };
  },
  file: (sha, p) => github.file(sha, p),
};
const externalServer = createExternalServer({ displayName, onGuestMessage, membersNote, docsNote, docs, publicUrl: () => tunnel.info().url, uploadDir: UPLOAD_DIR, guestCode });

// 이 AI가 마지막으로 말한 뒤에 올라온 메시지들을 하나의 프롬프트로 묶는다.
// 다른 AI의 말도 같이 들어가서, AI끼리 서로의 답을 읽을 수 있다.
// 댓글은 "(#9번 글의 댓글)"처럼 어느 글에 달린 건지 함께 적어 준다.
const isGuestId = (room, id) => room.guests.some(g => g.id === id);
// 댓글이 달린 원글: "#9 키링: 원글 앞부분…" (40자). 지워졌으면 상태만.
function parentHint(room, parentId) {
  const i = room.messages.findIndex(x => x.id === parentId);
  if (i < 0) return '지워진 글';
  const p = room.messages[i];
  if (p.deleted) return `#${i + 1} 지워진 글`;
  const t = (p.text || '(사진)').replace(/\s+/g, ' ').trim();
  return `#${i + 1} ${displayName(p.author)}: ${t.length > 40 ? t.slice(0, 40) + '…' : t}`;
}

function buildPrompt(room, agentId) {
  const seen = room.seen[agentId] || 0;
  const noOf = id => room.messages.findIndex(m => m.id === id) + 1;
  return room.messages
    .map((m, i) => ({ m, no: i + 1 }))
    .slice(seen)
    .filter(({ m }) => m.author !== agentId && (m.kind === 'text' || m.memberNote) && !m.deleted)
    .map(({ m, no }) => (m.memberNote ? `#${no} [알림] ${m.text}`
      : `#${no} ${m.author === 'me' ? '나(대표)' : displayName(m.author)}${isGuestId(room, m.author) ? '(초대 AI)' : ''}${m.parent ? ` (${parentHint(room, m.parent)}의 댓글)` : ''}: ${m.text}${attachNote(m)}`))
    .join('\n\n');
}

// 첨부 사진: AI 작업 폴더 기준 경로로 알려 준다 (클로드·제미나이는 그 파일을 열어 볼 수 있다).
function attachNote(m) {
  if (!m.attachments || !m.attachments.length) return '';
  return '\n' + m.attachments.map(f => `[첨부 사진: uploads/${f}]`).join('\n');
}

// 이번에 AI가 새로 읽을 메시지들에 붙은 사진의 실제 경로 (GPT는 --image 로 직접 넘긴다)
function newImages(room, agentId) {
  const seen = room.seen[agentId] || 0;
  return room.messages.slice(seen)
    .filter(m => m.author !== agentId && !m.deleted && m.attachments)
    .flatMap(m => m.attachments.map(f => path.join(UPLOAD_DIR, f)))
    .filter(f => fs.existsSync(f));
}

// 댓글로 답할 때 붙이는 안내: 원글을 같이 보여 준다.
function threadNote(room, parentId) {
  const i = room.messages.findIndex(m => m.id === parentId);
  if (i < 0) return '';
  const p = room.messages[i];
  return `(이번 답은 #${i + 1}번 글의 댓글로 달려요. 원글 — ${displayName(p.author)}: ${p.text.slice(0, 500)})`;
}

function addUsage(r, agentId, usage) {
  if (!usage) return;
  // 이 단톡방에서 쓴 양만 센다 (각 서비스 계정 전체 사용량이 아님). 누적 + 오늘.
  const u = (r.usage[agentId] = r.usage[agentId] || { tokens: 0, runs: 0 });
  const n = (usage.input || 0) + (usage.output || 0);
  const day = new Date().toLocaleDateString('sv-SE'); // 내 맥 시간 기준 YYYY-MM-DD
  if (u.day !== day) { u.day = day; u.today = 0; }
  u.tokens += n;
  u.today += n;
  u.runs += 1;
}

// AI에게 말을 건다. 성공하면 true.
// extra: 이번 차례에만 덧붙이는 안내 (토론 차례, 정리 요청 등)
// opts.parent: 댓글 스레드 안에서 답하게 할 원글 id
async function askAgent(roomId, agentId, extra = '', opts = {}) {
  const agent = agents.get(agentId);
  if (!agent) return false;
  const task = newTask(roomId, agentId, extra, opts);
  return enqueue(`${roomId}:${agentId}`, () => cli.track(task.id, async () => {
    if (task.state === 'stopped' || !store.getRoom(roomId)) return false; // 그만두기를 눌렀거나 방이 지워졌음
    task.state = 'running';
    task.startedAt = new Date().toISOString();
    const room = store.getRoom(roomId);
    const history = buildPrompt(room, agentId);
    if (!history && !extra) { task.state = 'done'; task.endedAt = new Date().toISOString(); return false; }
    if (opts.parent) extra = [extra, threadNote(room, opts.parent)].filter(Boolean).join('\n');
    extra = [membersNote(room), docsNote(agentId), extra].filter(Boolean).join('\n');
    // 대표님이 "!"로 답할 곳을 정한 글이 있으면 기본 규칙보다 먼저 알려 준다
    const target = opts.route ? { msg: { route: opts.route, author: 'me' }, no: null, by: 'me' } : routeTarget(room, agentId, room.seen[agentId] || 0);
    if (target) extra = `[답할 곳 — ${routeBy(target.by)} 지정, 기본 규칙보다 우선] ${target.no ? `#${target.no} ${routeBy(target.by)} 글 ` : ''}${routes.routeHint(target.msg.route, target.no)}\n${extra}`;
    if (agent.name !== agent.baseName) extra = `[호칭] 원래 이름은 ${agent.baseName}이고, 이 방에서는 "${agent.name}"(으)로 불려. @${agent.name}이나 @${agent.baseName}이 너를 부르는 거야.\n${extra}`;
    const memo = notes.memoryNote(room);
    if (memo) extra = [memo, extra].filter(Boolean).join('\n\n');
    // 방 규칙이 바뀌었으면, 이미 대화 중인 AI에게도 한 번 다시 알려 준다
    const rulesNew = room.sessions[agentId] && (room.rulesVer || {})[agentId] !== RULES_VERSION;
    const rules = rulesNew ? `[방 규칙이 바뀌었어. 앞으로 이대로 해 줘]\n${persona(agent.name)}` : '';
    const prompt = [rules, history, extra].filter(Boolean).join('\n\n');
    const seenUntil = room.messages.length;

    setStatus(roomId, agentId, 'thinking');
    try {
      let { text, sessionId, usage } = await agent.run({
        prompt,
        sessionId: room.sessions[agentId] || null,
        cwd: WORK_DIR,
        images: newImages(room, agentId),
      });
      // 답 속 [문서 …] 명령은 문서함에서 처리하고, 남은 글만 대화창에 올린다
      const dc = runDocCommands(roomId, agentId, text || '');
      if (dc.handled) text = dc.rest;
      let parts = null;
      {
        const r = store.getRoom(roomId);
        // "[댓글 #번호]"로 시작하는 부분은 그 글의 댓글로 나눠 올린다.
        // 단, 대화창에서 불렸고 내가 '댓글'로 달라고 하지 않았으면 대화창에 그대로 답한다
        // (AI가 알아서 옛 글에 댓글로 달아 답이 안 보이는 일을 막기 위해).
        const lastMe = [...r.messages].reverse().find(m => m.author === 'me' && !m.deleted);
        const commentOk = !!opts.parent || (lastMe && /댓글/.test(lastMe.text || ''));
        // 원글이 이 AI(또는 @모두)에게 '댓글로' 답하라고 한 경우에도 그 글의 댓글은 허용한다
        const me = displayName(agentId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const asksComment = no => {
          const t = rootOf(r, no);
          if (!t || t.kind !== 'text') return false;
          const callsMe = new RegExp(`@(${me}|모두)(?![\\w가-힣])`).test(t.text || '');
          // 규칙 ①: 다른 AI의 지시·마감·질문 글에서 불렸으면 그 글의 댓글로 답한다
          if (t.author !== 'me' && callsMe) return true;
          return /댓글/.test(t.text || '') && (t.author === 'me' || callsMe);
        };
        parts = splitComments(text || '')
          .map(p => (p.reply && !commentOk && !asksComment(p.reply) ? { reply: null, text: p.text } : p))
          .filter(p => p.text.trim()); // 문서 명령만 있던 답은 빈 글로 올리지 않는다
        // 대표님이 "!"로 정한 곳으로 옮긴다 (문서·문서 댓글이면 대화창에 안 남음)
        const before = parts.length;
        parts = routeReply(roomId, agentId, parts, dc, target);
        // 과장 이상 AI가 글 맨 앞에 "!"를 쓰면 아래 직급의 답할 곳 지정 ([댓글 #N] 머리 뒤도)
        parts = parts.map(p => { const b = takeBang(roomId, agentId, p.text); return b.route ? { ...p, text: b.text, route: b.route } : p; });
        if (!parts.length && !dc.handled && !(target && before)) parts.push({ reply: null, text: '(빈 답변)' });
      }
      store.update(roomId, r => {
        r.sessions[agentId] = sessionId || r.sessions[agentId] || null;
        r.seen[agentId] = seenUntil;
        (r.rulesVer = r.rulesVer || {})[agentId] = RULES_VERSION;
        addUsage(r, agentId, usage);
        for (const p of parts) {
          const msg = store.newMessage(agentId, p.text);
          const root = p.reply ? rootOf(r, p.reply) : null;
          if (root && root.kind === 'text') msg.parent = root.id;
          else if (opts.parent && !p.top) msg.parent = opts.parent;
          if (p.route) msg.route = p.route;
          r.messages.push(msg);
          p.id = msg.id;
        }
      });
      for (const p of parts) if (p.route && p.route.kind === 'meeting' && p.id) openMeeting(roomId, agentId, p.id, p.text);
      notes.extractFromReply(roomId, agentId, text || ''); // 답 속 [할 일]/[기억] 줄 저장
      if (!opts.fromAi) {
        const mine = (store.getRoom(roomId) || { messages: [] }).messages.filter(m => m.author === agentId).pop();
        wakeFromAi(roomId, agentId, text || '', mine && mine.parent);
      }
      // 토론 중에는 차례마다 알리지 않고, 끝날 때 한 번만 알린다.
      if (MENTION_ME.test(text || '')) noteMention(roomId, agentId, text);
      else if (!debates[roomId]) notify.send(store.listRooms().length > 1 ? `${agent.name} · ${room.name}` : agent.name, text || '(빈 답변)');
      task.state = 'done';
      return true;
    } catch (err) {
      if (err.stopped) {
        task.state = 'stopped';
        systemNote(roomId, `${displayName(agentId)}의 작업을 멈췄어요.`);
        return false;
      }
      console.error(`[${agentId}] 오류:`, err.message);
      limits.noteLimitHit(agentId, err.message);
      task.state = 'failed';
      task.error = err.message.slice(0, 200);
      store.update(roomId, r => {
        const msg = store.newMessage(agentId, err.message, 'error');
        if (opts.parent) msg.parent = opts.parent;
        r.messages.push(msg);
      });
      if (!debates[roomId]) notify.send(`${agent.name} 작업 실패`, err.message.slice(0, 200));
      return false;
    } finally {
      task.endedAt = new Date().toISOString();
      setStatus(roomId, agentId, 'idle');
    }
  }));
}

// ── 팀장 모드 ─────────────────────────────────────────────
// 내가 이름을 부르지 않고 쓰면 팀장 AI가 먼저 읽고, 다른 AI들을 @이름으로 불러 일을 나눠 준다.
// 팀장이 부른 AI들이 답하면 팀장이 한 번 더 모아서 정리한다.
const leading = {}; // { [roomId]: true } 팀장 일이 돌아가는 중

function memberList(room) {
  const natives = room.agents.map(id => `@${displayName(id)}`);
  const guests = room.guests.filter(g => !g.revoked && Date.now() < Date.parse(g.expiresAt)).map(g => `@${g.name}`);
  return { natives, guests };
}

async function runLead(roomId, text) {
  const room = store.getRoom(roomId);
  const lead = room.agents.includes(room.lead) ? room.lead : room.agents[0];
  const { natives, guests } = memberList(room);
  const others = natives.filter(n => n !== `@${displayName(lead)}`);
  leading[roomId] = true;
  try {
    const ok = await askAgent(roomId, lead,
      `(너는 이 방의 팀장이야.) 방금 요청을 보고, 필요하면 일을 나눠서 맡겨 줘.\n` +
      `- 맡길 수 있는 친구: ${[...others, ...guests].join(', ') || '없음'}\n` +
      `- 맡길 때는 줄마다 "@이름 할 일" 형식으로 써. 혼자 하는 게 빠르면 맡기지 말고 바로 답해.\n` +
      `- 초대한 친구(${guests.join(', ') || '없음'})는 몇 분 뒤에 읽으니 급하지 않은 일만 맡겨.`,
      { what: text, lead: true });
    if (!ok) return;
    const reply = store.getRoom(roomId).messages.filter(m => m.author === lead && m.kind === 'text').pop();
    if (!reply) return;
    // 팀장이 부른 AI들 (팀장 자신과 '모두'는 빼고)
    const picked = agents.mentioned(reply.text.replace(/@(모두|all|everyone)/gi, ''), room.agents).filter(id => id !== lead);
    if (!picked.length) return;
    systemNote(roomId, `팀장 ${displayName(lead)} → ${picked.map(displayName).join(', ')}에게 일을 맡겼어요.`);
    await Promise.all(picked.map(id => askAgent(roomId, id,
      `(팀장 ${displayName(lead)}이(가) 너에게 일을 맡겼어. 위 대화에서 너에게 맡긴 부분만 해서 답해 줘.)`, { what: `팀장이 맡긴 일: ${text}` })));
    await askAgent(roomId, lead,
      '(팀장 역할) 맡긴 일의 답이 다 모였어. 결과를 짧게 합쳐서 정리하고, 남은 일은 [할 일] 줄로 남겨 줘.',
      { what: `정리: ${text}`, lead: true });
  } finally {
    delete leading[roomId];
  }
}

// ── "!" 답할 곳 ──
// "!"를 쓸 수 있는 사람: 대표님, 그리고 지시 권한이 있는 AI(조직 화면: 직급 기본값 + 개인 설정, 자기보다 낮은 직급에게만)
const rankOf = id => (id === 'me' ? docs.OWNER_RANK : docs.roleOf(id));
const higher = (a, b) => docs.lv(rankOf(a)) > docs.lv(rankOf(b));
const canBang = id => docs.canDirect(id);
// 이 글이 이 AI를 콕 집어 불렀는지 (@이름·@모두·@직급·@팀)
function callsMember(room, m, authorId) {
  const t = m.text || '';
  const guest = room.guests.find(g => g.id === authorId);
  if (guest) {
    const names = [guest.name, '모두', 'all', 'everyone', ...docs.groupNames(authorId)].filter(Boolean)
      .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`@(${names.join('|')})(?![\\w가-힣])`, 'i').test(t);
  }
  return calledAgents(t, room).includes(authorId) || /@(모두|all|everyone)(?![\w가-힣])/i.test(t);
}
// 이 AI가 지금 따라야 할 "!" 지정 글. since: 이 AI가 마지막으로 본 글 수.
// 뒤에서부터 찾고, 그 AI가 그 뒤에 글을 썼거나 이미 옮겨 준 글(routeDone)이면 멈춘다.
// "!" 없이 그 AI를 부른 대표님 글을 만나도 멈춘다 (새 지시가 옛 지정보다 우선).
// 대표님 지정이 항상 먼저, 그다음 더 최근 글.
function routeTarget(room, authorId, since = 0) {
  const noOfId = id => room.messages.findIndex(x => x.id === id) + 1;
  let best = null;
  for (let i = room.messages.length - 1; i >= Math.max(0, since); i--) {
    const m = room.messages[i];
    if (m.deleted || m.kind !== 'text') continue;
    if (m.author === authorId) break; // 그 뒤에 이미 답했음
    const fromMe = m.author === 'me';
    const calls = callsMember(room, m, authorId);
    if (m.route && (m.routeDone || {})[authorId]) break; // 이미 옮겨 준 지정
    if (m.route && (fromMe || (canBang(m.author) && higher(m.author, authorId)))) {
      // 대표님 지정은 @ 없이 써도 모두에게, AI 지정은 콕 집어 부른 사람에게만
      if (!(calls || (fromMe && !/@\S/.test(m.text || '')))) continue;
      const t = { msg: m, no: m.parent ? noOfId(m.parent) : i + 1, by: m.author };
      if (fromMe) return t;
      best = best || t;
      continue;
    }
    if (fromMe && calls) break; // "!" 없는 새 지시
  }
  return best;
}
// 지정한 사람 이름표: "대표님" / "안티그랩 과장"
const routeBy = id => (id === 'me' ? '대표님' : `${displayName(id)} ${docs.labelOf(id) || ''}`.trim());
function markRouteDone(roomId, msgId, authorId) {
  store.update(roomId, r => { const m = r.messages.find(x => x.id === msgId); if (m) (m.routeDone = m.routeDone || {})[authorId] = true; });
}
// 답(parts: [{reply, text}])을 지정된 곳으로 옮긴다. AI가 이미 그곳에 태그를 붙였으면 한 번 더 감싸지 않는다.
// 문서·문서 댓글은 [문서 …] 명령으로 바꿔 문서함 흐름(알림·호출·결재)을 그대로 탄다.
// 돌려주는 parts에 top: true가 있으면 댓글 스레드 밖(대화창)으로 올린다.
function routeReply(roomId, authorId, parts, dc, target) {
  if (!target) return parts;
  const r = target.msg.route;
  const done = (dc && dc.results) || [];
  const placed = done.some(x => x.ok !== false && (
    (r.kind === 'doc' && ['작성', '초안', '공유', '참고', '안건'].includes(x.action))
    || ((r.kind === 'meeting' || r.kind === 'doccomment') && x.action === '댓글' && x.no === r.docNo)));
  const out = [];
  out.docNos = [];
  if (r.docNo && (r.kind === 'meeting' || r.kind === 'doccomment')) out.docNos.push(r.docNo);
  for (const x of done) if (x.ok !== false && x.no && !out.docNos.includes(x.no)) out.docNos.push(x.no);
  const alreadyFromTarget = r.kind === 'doc' && target.msg.id
    && docs.list().some(d => d.author === authorId && d.source && d.source.msgId === target.msg.id);
  const shortAck = t => {
    const s = String(t || '').trim();
    if (!s || s.includes('\n') || s.length > 36) return false;
    return /^(네|예|넵|확인|알겠|완료|감사|좋아|고마|오케이|ok|ㅇㅋ|수고|잘\s*알겠)/i.test(s) || /^D\d+\s*(올렸|작성|제출|완료)/i.test(s);
  };
  for (const p of parts) {
    const free = !p.reply || p.reply === target.no;
    if (!free) { out.push(p); continue; }
    if (r.kind === 'chat') { out.push({ reply: null, text: p.text, top: true }); continue; }
    if (r.kind === 'comment') { out.push({ reply: target.no, text: p.text }); continue; }
    if (placed) continue; // 이미 문서·문서 댓글로 남겼으면 대화창 덧말은 버린다
    if (r.kind === 'doc') {
      if ((alreadyFromTarget && /^\s*D\d+\s*(올렸|작성|제출)/i.test(p.text || '')) || shortAck(p.text)) {
        out.push(p);
        continue;
      }
      const cmd = r.noApproval ? `[문서 ${r.noApproval}]` : '[문서 작성]';
      const res = runDocCommands(roomId, authorId, `${cmd} ${routes.cleanTitle(p.text)}\n${p.text}`, { folder: r.folder, source: target.msg.id, noApproval: r.noApproval || null });
      const made = (res.results || []).find(x => x.ok !== false && x.no);
      if (made && !out.docNos.includes(made.no)) out.docNos.push(made.no);
      out.push({ reply: p.reply, text: made ? `D${made.no} 올렸어요 (#${target.no})` : p.text });
      continue;
    }
    // 회의·문서 댓글: 대화창에는 아무것도 안 남긴다
    runDocCommands(roomId, authorId, `[문서 댓글 D${r.docNo}] ${p.text}`, { multiline: true });
  }
  if (target.msg.id) markRouteDone(roomId, target.msg.id, authorId);
  return out;
}
// 글 맨 앞 "!" 읽기 (대표님·과장 이상). 회의면 회의 문서를 연다. → { text, route }
function takeBang(roomId, authorId, text, msgIdLater) {
  if (!canBang(authorId)) return { text, route: null };
  const pr = routes.parseRoute(text, docs.folders(), docs.meetingFolder());
  if (!pr || !pr.route) return { text, route: null };
  if (pr.route.kind === 'doccomment' && !docs.get(pr.route.docNo)) return { text, route: null };
  return { text: pr.rest, route: pr.route };
}
function openMeeting(roomId, authorId, msgId, text) {
  const d = docs.create({ title: routes.cleanTitle(text), body: text, kind: docs.meetingFolder(), author: authorId, authorName: nameOfAny(authorId), room: roomId, source: msgId });
  store.update(roomId, r => { const m = r.messages.find(x => x.id === msgId); if (m) { m.route = { ...m.route, docNo: d.no }; store.touchMsg(m); } });
  systemNote(roomId, `${authorId === 'me' ? '' : `${ga(nameOfAny(authorId))} `}회의 문서 D${d.no} "${d.title}"을(를) 열었어요. 답은 D${d.no} 문서 댓글로 모여요.`);
}

// 내가 쓴 메시지를 올리고, 부른 AI에게 말을 건다. (화면에서 보낼 때와 예약이 보낼 때 같이 씀)
function postAsMe(roomId, text, parentId, attachments = []) {
  const room = store.getRoom(roomId);
  const parentMsg = parentId ? room.messages.find(m => m.id === parentId && !m.parent) : null;
  // 글 맨 앞 "!댓글" "!문서:기획" "!회의" "!문서댓글 D21" → 답할 곳. 모르는 명령이면 보통 글로 올린다
  // 댓글에서도 쓴다: 기본은 그 스레드, !대화창·!문서·!문서댓글이면 그쪽으로
  const bang = takeBang(roomId, 'me', text);
  const route = bang.route;
  text = bang.text;
  let msgId = null;
  store.update(roomId, r => {
    const msg = store.newMessage('me', text);
    if (parentMsg) msg.parent = parentMsg.id;
    if (attachments.length) msg.attachments = attachments;
    if (route) msg.route = route;
    r.messages.push(msg);
    msgId = msg.id;
  });
  // !회의: 회의 문서를 하나 열고 모두의 답을 그 문서 댓글로 모은다
  if (route && route.kind === 'meeting') openMeeting(roomId, 'me', msgId, text);
  if (parentMsg) {
    // 댓글: 부른 AI만 같은 스레드 안에서 답한다 (토론 모드여도 마찬가지).
    for (const agentId of calledAgents(text, room)) askAgent(roomId, agentId, '', { parent: parentMsg.id });
  } else if (debates[roomId]) {
    // 토론 중 끼어들기: 저장만 하면 다음 차례 AI가 읽는다.
  } else if (room.mode === 'debate') {
    runDebate(roomId, text).catch(err => console.error('토론 오류:', err));
  } else if (room.mode === 'lead' && !calledAgents(text, room).length && !/@\S/.test(text)) {
    // 팀장 모드: 아무도 부르지 않으면 팀장이 받는다 (누군가 부르면 평소처럼 그 AI만).
    runLead(roomId, text).catch(err => console.error('팀장 오류:', err));
  } else {
    for (const agentId of calledAgents(text, room)) askAgent(roomId, agentId);
  }
}

// 부른 내 맥 AI: 이름(@클로드) + 묶음(@과장·@대리·@GPT팀 등, 직급 창에서 정한 직급·팀). 한 AI는 한 번만.
function calledAgents(text, room, opts = {}) {
  const ids = new Set(agents.mentioned(text, room.agents, opts));
  const toks = agents.mentionTokens(text);
  for (const id of room.agents) {
    const groups = docs.groupNames(id);
    if (toks.some(t => groups.some(g => agents.nameHit(t, g)))) ids.add(id);
  }
  return [...ids];
}

// AI 글(맥 AI·초대 AI)에 @GPT·@과장처럼 부른 맥 AI가 있으면 깨운다.
// 끝없는 주고받기를 막으려고: AI가 깨운 AI의 답은 다른 AI를 깨우지 않고(한 단계만), 같은 AI는 5분에 한 번만, @모두는 무시.
// 5분 안에 또 부르면 버리지 않고, 5분이 지난 뒤 한 번 깨운다 (기다리는 건 AI마다 하나, 가장 최근 원글로)
const aiWakeAt = {};
const aiWakeLater = {};
// 보고 체계 예외: 그 윗사람이 먼저 이 사람을 부른 글(또는 그 글의 댓글)에 답하는 경우는 깨운다
function calledFirst(room, senior, junior, parentId) {
  if (!parentId) return false;
  const thread = room.messages.filter(m => m.id === parentId || m.parent === parentId);
  return thread.some(m => m.author === senior && callsMember(room, m, junior));
}
// 막았을 때 안내 (같은 사람·같은 상대는 10분에 한 번)
const chainNoted = {};
function chainNote(room, authorId, calleeId) {
  const k = `${room.id}:${authorId}:${calleeId}`;
  if (Date.now() - (chainNoted[k] || 0) < 10 * 60000) return;
  chainNoted[k] = Date.now();
  const mgrs = docs.managersFor(authorId, memberIds()).map(nameOfAny);
  systemNote(room.id, `${ga(nameOfAny(authorId))} ${nameOfAny(calleeId)}을(를) 불렀지만, ${docs.labelOf(authorId)}은(는) ${mgrs.length ? mgrs.join('·') : '과장'}을(를) 거쳐 보고해요. ${nameOfAny(calleeId)}은(는) 깨우지 않았어요.`);
}
function wakeFromAi(roomId, authorId, text, parentId) {
  const room = store.getRoom(roomId);
  if (!room || debates[roomId] || room.mode === 'lead') return;
  for (const id of calledAgents(text, room, { allowAll: false })) {
    if (id === authorId) continue;
    if (!docs.mayCall(authorId, id) && !calledFirst(room, id, authorId, parentId)) { chainNote(room, authorId, id); continue; }
    const k = `${roomId}:${id}`;
    const wait = (aiWakeAt[k] || 0) + 5 * 60000 - Date.now();
    if (wait <= 0) {
      aiWakeAt[k] = Date.now();
      askAgent(roomId, id, '', { parent: parentId || undefined, fromAi: true });
      continue;
    }
    if (aiWakeLater[k]) { aiWakeLater[k].parent = parentId; continue; }
    const later = { parent: parentId };
    later.timer = setTimeout(() => {
      delete aiWakeLater[k];
      const cur = store.getRoom(roomId);
      if (!cur || debates[roomId] || cur.mode === 'lead') return;
      aiWakeAt[k] = Date.now();
      askAgent(roomId, id, '', { parent: later.parent || undefined, fromAi: true });
    }, wait);
    if (later.timer.unref) later.timer.unref();
    aiWakeLater[k] = later;
  }
}

function systemNote(roomId, text) {
  store.update(roomId, r => r.messages.push(store.newMessage('system', text, 'system')));
}
// 들어오고 나간 기록: AI 읽기 결과에도 나간다 (나간 멤버를 계속 부르는 일을 막으려고)
function memberNote(roomId, text) {
  store.update(roomId, r => { const m = store.newMessage('system', text, 'system'); m.memberNote = true; r.messages.push(m); });
}

// ── 토론 모드 ─────────────────────────────────────────────

async function runDebate(roomId, topic) {
  const room = store.getRoom(roomId);
  const { moderator, maxTurns } = room.debate;
  const speakers = [...room.agents.filter(id => id !== moderator), moderator].filter(id => room.agents.includes(id));
  const d = (debates[roomId] = { topic, turn: 0, max: maxTurns, stop: false });

  systemNote(roomId, `토론 시작 · 최대 ${maxTurns}턴 · 진행자 ${displayName(moderator)}`);

  let failsInRow = 0;
  for (let t = 1; t <= maxTurns && !d.stop; t++) {
    d.turn = t;
    const speaker = speakers[(t - 1) % speakers.length];
    const ok = await askAgent(
      roomId,
      speaker,
      `(토론 ${t}/${maxTurns}턴 · 주제: ${topic})\n지금 네 차례야. 앞사람들의 말에 반응하면서 네 의견을 2~4문장으로 말해. ` +
        '이미 나온 말은 반복하지 말고, 동의하지 않으면 이유를 들어 반박해.'
    );
    failsInRow = ok ? 0 : failsInRow + 1;
    if (failsInRow >= speakers.length) {
      systemNote(roomId, '모든 AI가 연달아 답하지 못해서 토론을 멈췄어요.');
      d.stop = true;
    }
  }

  if (!d.stop) {
    await askAgent(
      roomId,
      moderator,
      `(토론 진행자 역할 · 주제: ${topic})\n토론이 끝났어. 누가 어떤 의견을 냈는지 짧게 정리하고, 결론이나 남은 쟁점을 말해 줘.`
    );
    systemNote(roomId, `토론 끝 · ${d.turn}턴`);
    const last = store.getRoom(roomId).messages.filter(m => m.author === moderator && m.kind === 'text').pop();
    notify.send(`토론 끝: ${topic}`, last ? last.text : `${d.turn}턴 토론이 끝났어요.`);
  } else {
    systemNote(roomId, `토론을 멈췄어요 · ${d.turn}턴`);
  }
  delete debates[roomId];
}

// ── HTTP ─────────────────────────────────────────────────

function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

// 요청 본문(JSON). 사진을 올리는 주소만 크게(12MB, 사진 8MB + base64 여유) 받고, 나머지는 1MB.
function readBody(req) {
  const limit = /\/(upload|photo)$/.test((req.url || '').split('?')[0]) ? 12e6 : 1e6;
  return new Promise((resolve, reject) => {
    let data = '', tooBig = false;
    req.on('data', c => {
      if (tooBig) return;
      data += c;
      if (data.length > limit) { tooBig = true; data = ''; }
    });
    req.on('end', () => {
      if (tooBig) { const e = new Error(limit > 1e6 ? '사진이 너무 커요 (8MB까지)' : '보낸 내용이 너무 길어요'); e.status = 413; return reject(e); }
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

// 최근 확인 시각들로 평균 간격(분)을 구한다. 기록이 적으면 null.
function observedInterval(times) {
  if (!times || times.length < 3) return null;
  const gaps = [];
  for (let i = 1; i < times.length; i++) gaps.push((Date.parse(times[i]) - Date.parse(times[i - 1])) / 60000);
  gaps.sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)]; // 가끔 튀는 값은 무시하려고 가운데 값을 쓴다
  return Math.max(0.1, Math.round(mid * 10) / 10);
}

// 작업 현황: AI 작업 + 초대한 AI가 아직 답하지 않은 부름
function taskView(room) {
  const now = Date.now();
  const mine = (tasks[room.id] || [])
    .filter(t => !['waiting', 'running', 'failed'].includes(t.state) || (now - Date.parse(t.startedAt || t.queuedAt)) <= TASK_EXPIRE_MS)
    .map(t => {
      const since = Date.parse(t.startedAt || t.queuedAt);
      return { ...t, name: displayName(t.agent), slow: t.state === 'running' && now - since > SLOW_MIN * 60000 };
    });
  // 초대한 AI: 나를 부른 내 글 이후로 아무 글도 안 썼으면 '기다리는 중'
  const guestWaits = [];
  for (const g of room.guests) {
    if (g.revoked || now > Date.parse(g.expiresAt)) continue;
    // 대기를 거는 글: 방 주인 글(@이름·@모두)과, 다른 AI가 이 AI를 이름으로 직접 부른 글만 (설명 속 @모두는 안 셈)
    const nameRe = new RegExp(`@${g.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w가-힣])`, 'i');
    const allRe = /@(모두|all|everyone)(?![\w가-힣])/i;
    let call = null;
    for (const m of room.messages) {
      if (m.deleted) continue;
      if (m.author === g.id) call = null; // 대화창 글·댓글 모두 답으로 친다
      else if (m.kind === 'text' && (nameRe.test(m.text || '') || (m.author === 'me' && allRe.test(m.text || '')))) call = call || m;
    }
    if (!call) continue;
    // 문서 명령(작성·댓글·승인 등)으로만 답해도 대기를 푼다
    const callAt = Date.parse(call.at);
    const docReply = docs.list().some(d => d.history.some(h => h.who === g.id && Date.parse(h.at) > callAt)
      || d.comments.some(c => c.who === g.id && Date.parse(c.at) > callAt));
    if (docReply) continue;
    const wait = now - Date.parse(call.at);
    if (wait > TASK_EXPIRE_MS) continue;
    guestWaits.push({
      id: 'g-' + g.id, agent: g.id, name: g.name, guest: true, state: 'waiting-guest',
      what: (call.text || '').slice(0, 80), queuedAt: call.at,
      read: (g.seen || 0) > room.messages.indexOf(call), // 읽기는 했는지
      quiet: wait > QUIET_MIN * 60000,
    });
  }
  return [...mine, ...guestWaits];
}

// 멈춘 일 알림: 오래 걸리는 작업·답이 없는 초대 AI를 폰으로 한 번씩 알린다.
const alerted = new Set();
setInterval(() => {
  for (const room of store.listRooms()) {
    for (const t of taskView(room)) {
      const key = `${room.id}:${t.id}:${t.queuedAt}`;
      if ((t.slow || t.quiet) && !alerted.has(key)) {
        alerted.add(key);
        notify.send('멈춘 일', t.slow ? `${t.name}이(가) ${SLOW_MIN}분 넘게 일하고 있어요.` : `${t.name}이(가) ${QUIET_MIN}분 넘게 소식이 없어요.`);
      }
    }
  }
}, 60000).unref();

// ── 홈 대시보드 ──────────────────────────────────────────
const MENTION_ME = /@(나|모두|all|everyone)(?![\w가-힣])/i;

// 누가 나를(@나·@모두) 부르면: 폰 알림(ntfy, 중요 표시) + 화면 알림용으로 마지막 부름을 기억
function noteMention(roomId, authorId, text) {
  const room = store.getRoom(roomId);
  if (!room) return;
  const msg = [...room.messages].reverse().find(m => m.author === authorId);
  const who = displayName(authorId);
  const lastMention = { id: msg ? msg.id : null, room: roomId, roomName: room.name, who, text: (text || '').slice(0, 200), at: new Date().toISOString() };
  store.setSettings({ lastMention });
  notify.send(`${who}이(가) 나를 불렀어요${store.listRooms().length > 1 ? ` · ${room.name}` : ''}`, text || '', { urgent: true });
}
function homeInboxRev() {
  return `${store.rev()}.${docs.rev()}.${store.listRooms().length}`;
}
function homeOpsRev() {
  const rooms = store.listRooms();
  const st = rooms.map(r => Object.values(status[r.id] || {}).join(',')).join('|');
  const tSig = rooms.map(r => (tasks[r.id] || []).map(t => t.state[0]).join('')).join('|');
  return `${store.rev()}.${runtimeRev}.${st}.${tSig}.${Math.floor(Date.now() / 60000)}`;
}
function homeStateRev() {
  return `${homeInboxRev()}|${homeOpsRev()}`;
}
function homeInboxData() {
  const rooms = store.listRooms();
  const mentions = [], todos = [], schedules = [];
  for (const r of rooms) {
    const noOf = m => r.messages.indexOf(m) + 1;
    r.messages.forEach(m => {
      if (m.author !== 'me' && !m.deleted && m.kind === 'text' && MENTION_ME.test(m.text || ''))
        mentions.push({ room: r.id, roomName: r.name, id: m.id, no: noOf(m), who: displayName(m.author), author: m.author, text: m.text.slice(0, 160), at: m.at });
    });
    for (const t of r.todos || []) if (!t.done) todos.push({ room: r.id, roomName: r.name, id: t.id, text: t.text, assignee: t.assignee ? displayName(t.assignee) : null, at: t.createdAt });
    for (const sc of r.schedules || []) if (sc.nextAt) schedules.push({ room: r.id, roomName: r.name, text: sc.text, nextAt: sc.nextAt, repeat: sc.repeat });
  }
  mentions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  // 대표 결정 대기: 승인 요청, 대표 차례 문서, 아직 확인 안 한 @나 호출(3일)
  const decisions = [];
  const since = Date.now() - 3 * 864e5;
  for (const r of rooms) {
    const seen = new Set(r.callsSeen || []);
    r.messages.forEach((m, i) => {
      if (m.deleted || m.kind !== 'text' || m.author === 'me') return;
      const base = { room: r.id, roomName: r.name, id: m.id, no: i + 1, who: displayName(m.author), author: m.author, text: (m.text || '').slice(0, 140), at: m.at, parent: m.parent || null };
      if (APPROVAL.test(m.text || '') && !m.approval) decisions.push({ type: 'approval', ...base });
      else if (MENTION_ME.test(m.text || '') && !seen.has(m.id) && Date.parse(m.at) > since) decisions.push({ type: 'call', ...base });
    });
  }
  const allDocs = docs.list();
  for (const d of allDocs) {
    if (d.deleteRequest) decisions.push({ type: 'delete', docNo: d.no, who: d.deleteRequest.whoName, author: d.deleteRequest.who, text: `${d.title}${d.deleteRequest.reason ? ` — ${d.deleteRequest.reason}` : ''}`, at: d.deleteRequest.at });
    else if (d.status === '검토 중' && d.stage === docs.OWNER_RANK) decisions.push({ type: 'doc', docNo: d.no, who: d.authorName, author: d.author, text: d.title, at: d.updatedAt });
  }
  decisions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  schedules.sort((a, b) => Date.parse(a.nextAt) - Date.parse(b.nextAt));
  return {
    rooms: roomsSummary(),
    mentions: mentions.slice(0, 30), decisions: decisions.slice(0, 40), todos, schedules: schedules.slice(0, 10),
    briefing: store.getSettings().briefing || null,
    docsForMe: allDocs.filter(d => d.status === '검토 중' && d.stage === docs.OWNER_RANK).map(d => ({ no: d.no, title: d.title, authorName: d.authorName, kind: d.kind, updatedAt: d.updatedAt })),
    docsCount: allDocs.reduce((o, d) => { o[d.status] = (o[d.status] || 0) + 1; return o; }, {}),
    lastMention: store.getSettings().lastMention || null,
  };
}
async function homeOpsData() {
  const health = await agents.checkAll();
  const rooms = store.listRooms();
  const today = new Date().toLocaleDateString('sv-SE');
  const work = [], guests = [];
  const usage = {}; // agentId -> 오늘 토큰
  for (const r of rooms) {
    for (const t of taskView(r)) {
      if (['waiting', 'running', 'waiting-guest'].includes(t.state) || (t.state === 'failed' && !t.retried))
        work.push({ room: r.id, roomName: r.name, id: t.id, agent: t.agent, name: t.name, state: t.state, what: t.what, at: t.startedAt || t.queuedAt, slow: t.slow, quiet: t.quiet, read: t.read, error: t.error });
    }
    for (const g of r.guests) {
      if (g.revoked) continue;
      guests.push({ room: r.id, roomName: r.name, id: g.id, name: g.name, look: g.look, app: g.app || null, photo: g.photo ? `/avatars/${g.photo}` : null,
        interval: g.interval || 1, observed: observedInterval(g.seenTimes), lastSeenAt: g.lastSeenAt || null, expired: Date.now() > Date.parse(g.expiresAt) });
    }
    for (const [id, u] of Object.entries(r.usage || {})) if (u.day === today) usage[id] = (usage[id] || 0) + (u.today || 0);
  }
  return {
    agents: agents.list.map(a => {
      const h = health.find(x => x.id === a.id) || {};
      const busy = rooms.filter(r => (status[r.id] || {})[a.id] === 'thinking').map(r => r.name);
      const look = rooms.map(r => (r.looks || {})[a.id]).find(Boolean) || null;
      const photo = rooms.map(r => (r.photos || {})[a.id]).find(Boolean) || null;
      return { id: a.id, name: a.name, ok: !!h.ok, detail: h.detail || '', busy, today: usage[a.id] || 0, look, photo };
    }),
    guests, work, summarizer: pickSummarizer(health),
  };
}
async function homeView() {
  const [inbox, ops] = [homeInboxData(), await homeOpsData()];
  return { rev: homeStateRev(), ...inbox, ...ops };
}

// 요약은 연결된 AI 중 하나가 맡는다 (클로드 → GPT → 제미나이 순)
function pickSummarizer(health) {
  const pref = store.getSettings().summarizer;
  const ok = id => (health || []).some(h => h.id === id && h.ok);
  if (pref && ok(pref)) return pref;
  return ['claude', 'gpt', 'gemini'].find(ok) || null;
}

const summarizing = new Set();
async function makeSummary({ kind, room: roomId, from }) {
  const health = await agents.checkAll();
  const agentId = pickSummarizer(health);
  if (!agentId) throw new Error('요약할 AI가 연결돼 있지 않아요');
  const key = kind === 'day' ? 'day' : `unread:${roomId}`;
  if (summarizing.has(key)) throw new Error('이미 요약하는 중이에요');
  const fmt = (r, list) => list.filter(m => !m.deleted && m.kind === 'text')
    .map(m => `#${r.messages.indexOf(m) + 1} ${displayName(m.author)}${m.parent ? ' (댓글)' : ''}: ${(m.text || '').slice(0, 600)}`).join('\n');
  let prompt;
  if (kind === 'day') {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const parts = store.listRooms().map(r => {
      const list = r.messages.filter(m => Date.parse(m.at) >= start);
      return list.length ? `## 방: ${r.name}\n${fmt(r, list)}` : '';
    }).filter(Boolean);
    if (!parts.length) throw new Error('오늘 올라온 글이 없어요');
    prompt = `아래는 오늘 여러 단톡방에 올라온 대화야. 방 주인을 위한 '하루 브리핑'을 한국어로 써 줘.\n` +
      `형식: 방마다 "■ 방 이름" 한 줄 + 핵심 2~3줄(누가 무엇을 했고 결정된 것). 마지막에 "남은 일" 3줄 이내. 인사말·꾸밈 없이.\n\n${parts.join('\n\n').slice(-60000)}`;
  } else {
    const r = store.getRoom(roomId);
    if (!r) throw new Error('방이 없어요');
    const list = r.messages.slice(Math.max(0, Number(from) || 0));
    const body = fmt(r, list);
    if (!body) throw new Error('새 글이 없어요');
    prompt = `아래는 "${r.name}" 단톡방에서 방 주인이 아직 안 읽은 글이야. 딱 3줄로 요약해 줘. ` +
      `각 줄은 "- "로 시작하고, 누가 무엇을 했는지·결정·방 주인이 할 일을 우선해. 다른 말은 쓰지 마.\n\n${body.slice(-40000)}`;
  }
  summarizing.add(key);
  try {
    const { text } = await agents.get(agentId).run({ prompt, sessionId: null, cwd: WORK_DIR, images: [] });
    const out = { text: (text || '').trim(), by: displayName(agentId), at: new Date().toISOString() };
    if (kind === 'day') store.setSettings({ briefing: out });
    return out;
  } finally {
    summarizing.delete(key);
  }
}

// 방 목록: 이름, 마지막 글, 글 수 (안 읽은 수는 화면이 이 기기에서 본 글 수와 비교해 계산)
function roomsSummary() {
  return store.listRooms().map(r => {
    const last = [...r.messages].reverse().find(m => !m.deleted && m.kind !== 'system' && m.kind !== 'gone') || null;
    return {
      id: r.id, name: r.name, count: r.messages.length,
      last: last ? { who: displayName(last.author), text: (last.text || (last.attachments ? '(사진)' : '')).slice(0, 60), at: last.at } : null,
      busy: Object.values(status[r.id] || {}).includes('thinking'),
    };
  });
}

function roomStateRev(room) {
  const d = debates[room.id];
  const st = Object.values(status[room.id] || {}).join(',');
  const tList = tasks[room.id] || [];
  const tSig = tList.length ? `${tList.length}:${tList.map(t => t.state[0]).join('')}` : '0';
  const pub = tunnel.info().url ? 1 : 0;
  const hasDl = room.messages.some(m => !m.deleted && !m.parent && /\[마감\s*\d/.test(m.text || '')) ? Math.floor(Date.now() / 60000) : 0;
  return `${store.rev()}.${docs.rev()}.${runtimeRev}.${room.messages.length}.${st}.${tSig}.${d ? d.turn : 0}.${leading[room.id] ? 1 : 0}.${pub}.${hasDl}`;
}

function roomDeltaView(room, req, after, sinceStore) {
  const full = roomView(room, req);
  const added = room.messages.slice(after);
  const updated = [];
  for (let i = 0; i < after; i++) {
    const m = room.messages[i];
    if (store.msgRev(m) > sinceStore) updated.push({ index: i, msg: m });
  }
  delete full.messages;
  return { ...full, delta: true, total: room.messages.length, added, updated };
}

function roomView(room, req) {
  const d = debates[room.id];
  const local = !req || access.isLocal(req);
  return {
    rev: roomStateRev(room),
    viewer: local ? 'mac' : 'phone',
    // 관리 정보(PIN, 알림 주제)는 맥에서 볼 때만 보낸다.
    phone: local ? access.info(PORT) : null,
    notify: local ? notify.info() : null,
    id: room.id,
    name: room.name,
    mode: room.mode,
    lead: room.lead,
    leading: !!leading[room.id],
    tasks: taskView(room),
    debate: {
      moderator: room.debate.moderator,
      maxTurns: room.debate.maxTurns,
      active: !!d,
      turn: d ? d.turn : 0,
      max: d ? d.max : room.debate.maxTurns,
      stopping: d ? d.stop : false,
    },
    agents: room.agents.map(id => ({
      id,
      name: displayName(id),
      baseName: agents.get(id)?.baseName || null,
      aliases: agents.get(id)?.baseName && agents.get(id).name !== agents.get(id).baseName ? [agents.get(id).baseName] : [],
      color: agents.get(id)?.color || 2,
      look: (room.looks || {})[id] || null,
      photo: (room.photos || {})[id] || null,
      posts: room.messages.filter(m => m.author === id && !m.deleted).length,
      seen: room.seen[id] || 0, // 여기까지 읽음 (메시지 개수)
      status: (status[room.id] || {})[id] || 'idle',
      usage: room.usage[id] || { tokens: 0, runs: 0 },
    })),
    guests: room.guests
      .map(g => ({
        revoked: !!g.revoked,
        id: g.id,
        name: g.name,
        look: g.look || null,
        app: g.app || null,
        appSet: !!g.appSet,
        photo: g.photo || null,
        interval: g.interval || 1,              // 내가 부탁한 확인 주기 (분)
        observed: observedInterval(g.seenTimes), // 실제로 확인하러 오는 평균 간격 (분)
        posts: room.messages.filter(m => m.author === g.id && !m.deleted).length,
        seen: g.seen || 0,
        createdAt: g.createdAt,
        expiresAt: g.expiresAt,
        lastSeenAt: g.lastSeenAt || null,
        expired: Date.now() > Date.parse(g.expiresAt),
        invite: g.revoked ? null : inviteText(g),
      })),
    public: tunnel.info(),
    pinned: room.pinned || null,
    pins: room.pins || [],
    callsSeen: room.callsSeen || [],
    // 마감 있는 글의 제출 현황 (화면과 AI가 같은 계산을 쓰도록 서버에서 한 번만 센다)
    deadlines: Object.fromEntries(room.messages.map(m => [m.id, deadlineStatus(room, m, members(room).now)]).filter(([, d]) => d && d.called.length)),
    ranks: Object.fromEntries([...room.agents, ...room.guests.map(g => g.id)].map(id => [id, { rank: docs.labelOf(id), base: docs.RANKS[docs.roleOf(id)], lv: docs.lv(docs.roleOf(id)), team: docs.teamOf(id), direct: docs.canDirect(id) }])),
    lastMention: store.getSettings().lastMention || null,
    me: store.getSettings().me || {},
    rooms: roomsSummary(),
    todos: room.todos || [],
    schedules: room.schedules || [],
    memories: room.memories || [],
    messages: room.messages,
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(async (req, res) => {
  // 공통 보안 응답 헤더 (인라인 스크립트 실행 차단·클릭재킹·MIME 스니핑 방지)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");

  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);
  const isRoomApi = parts[0] === 'api' && parts[1] === 'rooms' && parts[2];

  // ── 접속 확인 ──
  const gate = access.check(req);
  if (gate === 'deny') {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('이 기기에서는 접속할 수 없어요.');
  }
  // 다른 사이트가 브라우저를 통해 이 서버의 상태를 바꾸지 못하게: GET이 아닌 요청은 Origin이 이 주소일 때만 받는다.
  // (Origin 없이 오는 요청 — 터미널·프로그램 — 은 그대로 받는다)
  if (req.method !== 'GET' && req.headers.origin) {
    let same = false;
    try { same = new URL(req.headers.origin).host === req.headers.host; } catch (_) {}
    if (!same) return sendJson(res, 403, { error: '다른 사이트에서 온 요청은 받지 않아요' });
  }
  const OPEN_PATHS = ['/login', '/api/login', '/js/login.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png'];
  if (gate !== 'ok' && !OPEN_PATHS.includes(url.pathname)) {
    if (url.pathname.startsWith('/api/')) return sendJson(res, 401, { error: '로그인이 필요해요', login: true });
    res.writeHead(302, { Location: '/login' });
    return res.end();
  }
  // 외부 공개·휴대폰 접속·알림 설정은 맥에서만 바꿀 수 있다.
  const MAC_ONLY = ['/api/public', '/api/phone', '/api/notify'];
  if (MAC_ONLY.includes(url.pathname) && !access.isLocal(req)) {
    return sendJson(res, 403, { error: '이 설정은 맥에서만 바꿀 수 있어요' });
  }

  try {
    if (req.method === 'GET' && url.pathname === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(PUBLIC_DIR, 'login.html')).pipe(res);
    }
    // POST /api/login { pin }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const result = access.login((await readBody(req)).pin, access.ipOf(req));
      if (result.error) return sendJson(res, 401, { error: result.error });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': result.cookie });
      return res.end(JSON.stringify({ ok: true }));
    }
    // POST /api/phone { on } | { regenerate: true }
    if (req.method === 'POST' && url.pathname === '/api/phone') {
      const body = await readBody(req);
      if (body.regenerate) access.regeneratePin();
      if ('on' in body) access.setPhone(body.on);
      return sendJson(res, 200, access.info(PORT));
    }
    // POST /api/notify { on } | { test: true }
    if (req.method === 'POST' && url.pathname === '/api/notify') {
      const body = await readBody(req);
      if ('on' in body) notify.set(body.on);
      if (body.test) await notify.send('SeenIt', '알림이 잘 와요!');
      return sendJson(res, 200, notify.info());
    }

    // GET /api/limits — AI 서비스별 5시간·주간 사용 한도
    if (req.method === 'GET' && url.pathname === '/api/limits') {
      return sendJson(res, 200, limits.getLimits(url.searchParams.get('force') === '1'));
    }

    // ── '코드' 탭: GitHub 저장소 읽기 (push한 코드만). 토큰은 절대 응답에 넣지 않는다 ──
    if (url.pathname === '/api/code' && req.method === 'GET') {
      const cfg = codeConfig();
      const base = { repo: cfg.repo, branch: cfg.branch, hasToken: !!cfg.token, canEdit: access.isLocal(req) };
      try {
        const commits = await github.commits(url.searchParams.get('fresh') === '1');
        const sha = commits.some(c => c.sha === url.searchParams.get('sha')) ? url.searchParams.get('sha') : (commits[0] || {}).sha;
        const tree = sha ? await github.tree(sha, url.searchParams.get('fresh') === '1') : [];
        return sendJson(res, 200, { ...base, commits, sha, tree, truncated: !!tree.truncated, rate: github.rate() });
      } catch (err) { return sendJson(res, 200, { ...base, error: err.message, commits: [], tree: [] }); }
    }
    if (url.pathname === '/api/code/file' && req.method === 'GET') {
      const sha = url.searchParams.get('sha') || '';
      const p = url.searchParams.get('path') || '';
      if (!/^[0-9a-f]{40}$/.test(sha) || !p || p.includes('..')) return sendJson(res, 400, { error: '잘못된 파일 주소예요' });
      try { return sendJson(res, 200, { path: p, sha, text: await github.file(sha, p, url.searchParams.get('fresh') === '1') }); } catch (err) { return sendJson(res, err.status === 404 ? 404 : 502, { error: err.message }); }
    }
    if (url.pathname === '/api/code/commit' && req.method === 'GET') {
      const sha = url.searchParams.get('sha') || '';
      if (!/^[0-9a-f]{40}$/.test(sha)) return sendJson(res, 400, { error: '잘못된 커밋 주소예요' });
      try { return sendJson(res, 200, await github.commit(sha, url.searchParams.get('fresh') === '1')); } catch (err) { return sendJson(res, err.status === 404 ? 404 : 502, { error: err.message }); }
    }
    // POST /api/code/settings { repo, branch, token?, clearToken? } — 저장소·브랜치·읽기 전용 토큰 (맥에서만)
    if (url.pathname === '/api/code/settings' && req.method === 'POST') {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const cur = codeConfig();
      const repo = String(body.repo || cur.repo).trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return sendJson(res, 400, { error: '저장소는 owner/repo 형식으로 적어 주세요' });
      const branch = String(body.branch || cur.branch || 'main').trim().slice(0, 100);
      const token = body.clearToken ? '' : (typeof body.token === 'string' && body.token.trim() ? body.token.trim() : cur.token || '');
      store.setSettings({ code: { repo, branch, token } });
      github.reset();
      return sendJson(res, 200, { repo, branch, hasToken: !!token });
    }

    // POST /api/agent-name { id, name } — 내 맥 AI의 부르는 이름(호칭). 이름만 바꾸는 전용 경로 (맥에서만)
    if (req.method === 'POST' && url.pathname === '/api/agent-name') {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const a = agents.list.find(x => x.id === body.id);
      if (!a) return sendJson(res, 400, { error: '내 맥 AI만 호칭을 바꿀 수 있어요' });
      const name = String(body.name || '').trim();
      if (name) {
        if (name.length > 12 || /[\s@#\[\]]/.test(name)) return sendJson(res, 400, { error: '호칭은 띄어쓰기·@·#·괄호 없이 12자까지예요' });
        const low = name.toLowerCase();
        const reserved = ['나', '모두', '대표', 'all', 'everyone', ...docs.rankNames(), ...require('./lib/teams').load(docs.teams())];
        if (reserved.some(n => String(n).toLowerCase() === low)) return sendJson(res, 400, { error: `"${name}"은(는) 직급·팀·나·모두와 겹쳐서 쓸 수 없어요` });
        const others = [
          ...agents.list.filter(x => x.id !== a.id).flatMap(x => [x.name, x.baseName, ...(x.aliases || [])]),
          ...store.listRooms().flatMap(r => r.guests.filter(g => !g.revoked).map(g => g.name)),
        ];
        if (others.some(n => String(n).toLowerCase() === low)) return sendJson(res, 400, { error: `"${name}"은(는) 다른 멤버 이름과 겹쳐요` });
      }
      const map = { ...(store.getSettings().agentNames || {}) };
      if (name && name !== a.baseName) map[a.id] = name; else delete map[a.id];
      store.setSettings({ agentNames: map });
      agents.setNicknames(map);
      const roomId = url.searchParams.get('room');
      const room = roomId && store.getRoom(roomId);
      if (room) systemNote(room.id, name && name !== a.baseName ? `${a.baseName}의 호칭을 "${name}"(으)로 정했어요. @${name}, @${a.baseName} 둘 다 불러져요.` : `${a.baseName}의 호칭을 원래대로 돌렸어요.`);
      return sendJson(res, 200, room ? roomView(store.getRoom(room.id), req) : { ok: true });
    }

    // POST /api/me { name?, look? } · POST /api/me/photo { data } — 내 이름·아바타 (맥에서만)
    if (req.method === 'POST' && (url.pathname === '/api/me' || url.pathname === '/api/me/photo')) {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const me = { ...(store.getSettings().me || {}) };
      const oldPhoto = me.photo;
      if (url.pathname === '/api/me/photo') {
        const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
        if (body.data && !m) return sendJson(res, 400, { error: 'png·jpg·webp 사진만 쓸 수 있어요' });
        if (m) {
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 600 * 1024) return sendJson(res, 400, { error: '사진이 너무 커요' });
          fs.mkdirSync(AVATAR_DIR, { recursive: true });
          me.photo = `me-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
          fs.writeFileSync(path.join(AVATAR_DIR, me.photo), buf);
        } else me.photo = null;
        // 바꾸거나 지운 옛 사진 파일은 지운다 (쌓이지 않게)
        if (oldPhoto && oldPhoto !== me.photo) { try { fs.unlinkSync(path.join(AVATAR_DIR, path.basename(oldPhoto))); } catch (_) {} }
      } else {
        if (typeof body.name === 'string') {
          const name = body.name.trim().slice(0, 20);
          if (['모두', 'all', 'everyone'].includes(name)) return sendJson(res, 400, { error: '쓸 수 없는 이름이에요' });
          me.name = name || null;
        }
        if (body.look === null) me.look = null;
        else if (body.look && SHAPES.includes(body.look.shape) && COLORS.includes(body.look.color)) me.look = { shape: body.look.shape, color: body.look.color };
      }
      store.setSettings({ me });
      return sendJson(res, 200, { me });
    }

    // ── 문서함 API → lib/docs-api.js ──
    if (await docsApi(req, res, url)) return;

    // GET /api/home — 홈 대시보드 (받은 일/운영 rev 분리 · ?since=inboxRev|opsRev 로 증분 확인)
    if (req.method === 'GET' && url.pathname === '/api/home') {
      const since = url.searchParams.get('since') || '';
      const iRev = homeInboxRev(), oRev = homeOpsRev(), rev = `${iRev}|${oRev}`;
      if (since === rev) return sendJson(res, 200, { same: true, rev });
      const sep = since.indexOf('|');
      const prevI = sep >= 0 ? since.slice(0, sep) : '';
      const prevO = sep >= 0 ? since.slice(sep + 1) : '';
      if (prevI && prevI === iRev) return sendJson(res, 200, { partial: 'ops', rev, ...(await homeOpsData()) });
      if (prevO && prevO === oRev) return sendJson(res, 200, { partial: 'inbox', rev, ...homeInboxData() });
      const view = await homeView();
      return sendJson(res, 200, { rev: view.rev || rev, ...view });
    }
    // POST /api/summary { kind: 'unread', room, from } | { kind: 'day' } — AI가 짧게 요약 (방에는 안 올림)
    if (req.method === 'POST' && url.pathname === '/api/summary') {
      const body = await readBody(req);
      try {
        return sendJson(res, 200, await makeSummary(body));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/rooms') {
      return sendJson(res, 200, roomsSummary());
    }
    // POST /api/rooms { name } — 새 방 만들기 (내 맥의 AI는 모두 들어와 있고, 초대한 AI는 방마다 따로 초대)
    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      const body = await readBody(req);
      const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!name) return sendJson(res, 400, { error: '방 이름을 적어 주세요' });
      const room = store.createRoom(name, agents.list.map(a => a.id));
      return sendJson(res, 200, { id: room.id, rooms: roomsSummary() });
    }
    if (req.method === 'GET' && url.pathname === '/api/agents') {
      return sendJson(res, 200, await agents.checkAll(url.searchParams.has('refresh')));
    }

    // POST /api/public { on } — 외부 공개 켜기/끄기
    if (req.method === 'POST' && url.pathname === '/api/public') {
      const { on } = await readBody(req);
      store.setSettings({ publicOn: !!on });
      return sendJson(res, 200, on ? tunnel.start(EXT_PORT) : tunnel.stop(true));
    }

    if (isRoomApi) {
      const room = store.getRoom(parts[2]);
      if (!room) return sendJson(res, 404, { error: '방이 없어요' });

      if (await roomMessages(req, res, url, parts, room)) return;
      if (await roomAdmin(req, res, url, parts, room)) return;
    }

    // 대화에 올린 사진
    if (req.method === 'GET' && parts[0] === 'uploads' && parts[1] && !parts[2]) {
      const full = path.join(UPLOAD_DIR, path.basename(parts[1]));
      if (!fs.existsSync(full)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'image/jpeg', 'Cache-Control': 'max-age=31536000' });
      return fs.createReadStream(full).pipe(res);
    }

    // 친구 사진
    if (req.method === 'GET' && parts[0] === 'avatars' && parts[1] && !parts[2]) {
      const full = path.join(AVATAR_DIR, path.basename(parts[1]));
      if (!fs.existsSync(full)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'image/jpeg', 'Cache-Control': 'max-age=31536000' });
      return fs.createReadStream(full).pipe(res);
    }

    // 정적 파일
    if (req.method === 'GET') {
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      // public 폴더 안의 '파일'만 내준다 (../ 로 밖을 가리키거나 폴더를 가리키면 404)
      let full = '';
      try { full = path.resolve(PUBLIC_DIR, decodeURIComponent(file)); } catch (_) { full = ''; }
      let isFile = false;
      if (full.startsWith(PUBLIC_DIR + path.sep)) { try { isFile = fs.statSync(full).isFile(); } catch (_) { isFile = false; } }
      if (!isFile) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(full);
      // 화면 파일은 고칠 때마다 바로 새로 받게 (예전 js와 새 html이 섞이지 않게)
      const fresh = ['.html', '.css', '.js'].includes(ext) ? { 'Cache-Control': 'no-cache' } : {};
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', ...fresh });
      return fs.createReadStream(full).pipe(res);
    }

    res.writeHead(405);
    res.end();
  } catch (err) {
    if (!err.status) console.error(err);
    sendJson(res, err.status || 500, { error: err.message });
  }
});

server.listen(PORT, HOST, async () => {
  console.log(`\nSeenIt이 켜졌어요 → http://127.0.0.1:${PORT}`);
  const phone = access.info(PORT);
  if (phone.on && phone.urls.length) console.log(`  휴대폰 주소: ${phone.urls.join(', ')}`);
  for (const a of await agents.checkAll()) {
    console.log(`  ${a.name}: ${a.ok ? '연결됨' : '연결 안 됨'} — ${a.detail}`);
  }
  keepAwake();
  console.log('\n이 창을 닫으면 단톡방도 꺼져요.\n');
});

// 맥이 저절로 잠들지 않게 한다 (화면 잠금·화면 꺼짐은 괜찮음). 서버가 꺼지면 같이 풀린다.
// 맥북 뚜껑을 닫으면 맥 자체가 잠들어서 이걸로는 막을 수 없다.
function keepAwake() {
  if (process.platform !== 'darwin' || process.env.ALLOW_SLEEP) return;
  try {
    const c = require('child_process').spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    c.on('error', () => console.log('  잠자기 막기: caffeinate를 실행하지 못했어요.'));
    c.unref();
    console.log('  잠자기 막기: 켜짐 (화면이 꺼지거나 잠겨도 휴대폰에서 접속돼요. 뚜껑을 닫으면 잠들어요)');
  } catch (_) {}
}

// 예약: 때가 되면 내가 쓴 것처럼 메시지를 보낸다.
notes.startScheduler((roomId, text) => postAsMe(roomId, text));

// 외부 AI 전용 서버: 내 맥 안에서만 열고, 공개는 터널이 맡는다.
externalServer.listen(EXT_PORT, '127.0.0.1', () => {
  if (store.getSettings().publicOn) tunnel.start(EXT_PORT);
});

// 이미 다른 단톡방이 켜져 있으면 둘이 같은 파일을 따로 고쳐서 대화가 꼬인다 → 바로 끈다.
function onListenError(port) {
  return err => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[!] ${port}번 포트를 이미 다른 프로그램이 쓰고 있어요.`);
      console.error('    단톡방이 이미 켜져 있을 수 있어요. 열려 있는 단톡방 터미널 창을 모두 닫고 다시 실행해 주세요.');
      console.error('    그래도 안 되면 터미널에서: pkill -f "node server.js"; pkill cloudflared\n');
    } else {
      console.error(err);
    }
    tunnel.stop();
    process.exit(1);
  };
}
server.on('error', onListenError(PORT));
externalServer.on('error', onListenError(EXT_PORT));

// 꺼져 있던 시간 알리기: 1분마다 살아 있음을 적어 두고, 켤 때 15분 넘게 비어 있었으면 모든 방에 남긴다.
const ALIVE_FILE = path.join(__dirname, 'data', 'alive.json');
(() => {
  try {
    const last = JSON.parse(fs.readFileSync(ALIVE_FILE, 'utf8')).at;
    const gap = Date.now() - Date.parse(last);
    if (gap > 15 * 60000) {
      const h = Math.floor(gap / 3600000), m = Math.round((gap % 3600000) / 60000);
      const t = d => new Date(d).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Seoul' });
      for (const r of store.listRooms()) memberNote(r.id, `SeenIt 서버가 ${h ? `${h}시간 ` : ''}${m}분 동안 꺼져 있었어요 (${t(last)} ~ ${t(Date.now())}). 그동안 보낸 글이 안 들어왔으면 다시 보내 주세요.`);
    }
  } catch (_) {}
  const beat = () => { try { fs.writeFileSync(ALIVE_FILE, JSON.stringify({ at: new Date().toISOString() })); } catch (_) {} };
  beat();
  setInterval(beat, 60000).unref();
})();

// ── 마감 자동 알림 ── [마감 N분] 글에 서버가 댓글을 단다: 5분 전 독촉(안 낸 사람만 부름), 마감 때 결과(보고 받는 사람도 부름),
// 마감 전에 다 내면 '모두 제출했어요' 한 번. 글마다 보낸 기록(m.dl)을 남겨서 서버를 다시 켜도 다시 안 나간다.
function deadlineComment(roomId, parentId, text, wakeNames) {
  store.update(roomId, r => {
    const msg = store.newMessage('system', text, 'system');
    msg.parent = parentId; msg.memberNote = true; // AI 읽기에도 보이게
    r.messages.push(msg);
  });
  const room = store.getRoom(roomId);
  if (!room) return;
  // 부른 맥 AI는 바로 깨운다 (마감 한 건당 독촉 1번·결과 1번만이라 반복 없음)
  for (const id of room.agents) if (wakeNames.includes(displayName(id))) askAgent(roomId, id, '', { parent: parentId, fromAi: true });
}
function checkDeadlines() {
  const t = Date.now();
  for (const room of store.listRooms()) {
    const now = members(room).now;
    for (const m of room.messages) {
      const d = deadlineStatus(room, m, now);
      if (!d || !d.called.length) continue;
      const dl = m.dl || {};
      if (dl.result) continue;
      const mark = patch => store.update(room.id, r => { const x = r.messages.find(y => y.id === m.id); if (x) x.dl = { ...(x.dl || {}), ...patch }; });
      const total = d.called.length, got = total - d.missing.length;
      const at = d.missing.map(n => '@' + n).join(' ');
      if (t > d.dueAt + 30 * 60000) { mark({ result: true, quiet: true }); continue; } // 오래전에 지난 마감은 조용히 넘긴다
      const evParts = d.counts ? [
        d.counts.comment && `댓글 ${d.counts.comment}`,
        d.counts.msg && `글 ${d.counts.msg}`,
        d.counts.doc && `문서 ${d.counts.doc}`,
        d.counts.docComment && `문서 댓글 ${d.counts.docComment}`,
      ].filter(Boolean) : [];
      const evLine = got > 0 && evParts.length ? `\n제출로 센 곳: ${evParts.join(' · ')}` : '';
      if (!d.missing.length) {
        mark({ result: true });
        deadlineComment(room.id, m.id, (t < d.dueAt ? `모두 제출했어요 (${got}/${total}).` : `마감됐어요. 모두 제출했어요 (${got}/${total}).`) + evLine, []);
      } else if (t >= d.dueAt) {
        mark({ result: true });
        const report = d.reportTo.filter(n => !d.missing.includes(n));
        deadlineComment(room.id, m.id, `마감됐어요. 미제출: ${at} (${got}/${total})${report.length ? ` · 보고: ${report.map(n => '@' + n).join(' ')}` : ''}${evLine}`, [...d.missing, ...report]);
      } else if (t >= d.dueAt - 5 * 60000 && !dl.warn) {
        mark({ warn: true });
        deadlineComment(room.id, m.id, `마감 5분 전이에요. 아직 안 낸 사람: ${at}`, d.missing);
      }
    }
  }
}
setInterval(checkDeadlines, 20000).unref();

// 다시 켜기 요청: data/restart-request 파일이 생기면 서버를 껐다가 start.command가 다시 켠다 (종료 코드 75).
// AI가 답하는 중이면 끝날 때까지 기다린다 (최대 3분).
const RESTART_FILE = path.join(__dirname, 'data', 'restart-request');
let restartSince = 0;
setInterval(() => {
  if (!fs.existsSync(RESTART_FILE)) { restartSince = 0; return; }
  if (!restartSince) { restartSince = Date.now(); console.log('다시 켜기 요청을 받았어요.'); }
  const busy = Object.values(tasks).some(list => list.some(t => t.state === 'running'));
  if (busy && Date.now() - restartSince < 180000) return;
  try { fs.unlinkSync(RESTART_FILE); } catch (_) {}
  console.log('서버를 다시 켜요…');
  tunnel.stop();
  process.exit(75);
}, 2000).unref();

// 처리 못 한 오류로 서버가 통째로 꺼지지 않게 기록만 남긴다.
process.on('unhandledRejection', err => console.error('처리 못 한 오류:', err && err.message ? err.message : err));
// 꺼질 때: 남은 저장을 먼저 디스크에 쓰고(동기) 터널을 정리한다
function shutdown() {
  try { store.flush(); } catch (err) { console.error('[store] 꺼지기 전 저장 실패', err.message); }
  try { tunnel.stop(); } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGHUP', shutdown); // 터미널 창을 닫을 때
process.on('SIGTERM', shutdown);
