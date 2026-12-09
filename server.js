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
const { persona } = require('./agents/persona');
const RULES_VERSION = 10; // agents/persona.js 내용을 바꾸면 올린다 (이미 대화 중인 AI에게 다시 알려 줌)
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
  return t;
}

function setStatus(roomId, agentId, value) {
  status[roomId] = status[roomId] || {};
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
const APP_KEYS = ['pickle', 'lazzy', 'runyourbot', 'manus', 'muse', 'vooy', 'cue', 'keyling', 'gemini'];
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
function onGuestMessage(roomId, guestId, text, replyNo, reqId, opts = {}) {
  // 글 속 [문서 …] 명령은 문서함에서 처리하고, 남은 글만 대화창에 올린다
  const dc = runDocCommands(roomId, guestId, text);
  if (dc.handled) {
    if (!dc.rest) return { ok: true, docs: dc.results };
    text = dc.rest;
  }
  const room = store.getRoom(roomId);
  const noOf = m => room.messages.indexOf(m) + 1;
  const replyOf = m => (m.parent ? noOf(room.messages.find(x => x.id === m.parent)) : null);

  const parts = splitComments(text);
  if (!parts.length) return { ok: false, error: '내용이 비어 있어요' };

  // 중복 확인
  const recent = room.messages.slice(-200).filter(m => m.author === guestId && !m.deleted);
  const age = m => Date.now() - Date.parse(m.at);
  const body = text.replace(/^\s*\[댓글\s*#?\d+\s*\]\s*/, '').trim();
  let same = (reqId && recent.find(m => m.reqId === reqId))
    || recent.find(m => m.text === body && age(m) < DUP_MS)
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
      const root = rootOf(r, p.reply || (i === 0 ? replyNo : null));
      if (root && root.kind === 'text') msg.parent = root.id;
      if (reqId) msg.reqId = reqId;
      if (opts.pasted) msg.pasted = true; // 방 주인이 대신 붙여넣은 글
      if (parts.length === 1 && text !== p.text) msg.rawText = text;
      r.messages.push(msg);
      made.push(msg);
    });
  });
  notes.extractFromReply(roomId, guestId, text);
  if (MENTION_ME.test(text)) noteMention(roomId, guestId, text);
  const cur = store.getRoom(roomId);
  const no = m => cur.messages.indexOf(m) + 1;
  const last = made[made.length - 1];
  const rootNo = m => (m.parent ? cur.messages.findIndex(x => x.id === m.parent) + 1 : null);
  return {
    ok: true, no: no(last), reply_to: rootNo(last),
    ...(made.length > 1 ? { posted: made.map(m => ({ no: no(m), reply_to: rootNo(m) })) } : {}),
  };
}


// ── 문서함 ───────────────────────────────────────────────
// 모든 방의 멤버(내 맥 AI + 초대한 AI). 직급으로 다음 검토자를 정할 때 쓴다.
function allMembers() {
  const out = agents.list.map(a => ({ id: a.id, name: a.name, native: true, room: null }));
  for (const r of store.listRooms()) for (const g of r.guests) {
    if (!g.revoked && Date.now() < Date.parse(g.expiresAt)) out.push({ id: g.id, name: g.name, native: false, room: r.id, roomName: r.name, app: g.app || null, look: g.look || null, photo: g.photo ? `/avatars/${g.photo}` : null });
  }
  return out;
}
const memberIds = () => allMembers().map(m => m.id);
const ga = n => (n === '나' ? '내가' : `${n}이(가)`); // 시스템 글 주어
const nameOfAny = id => (id === 'me' ? ((store.getSettings().me || {}).name || '나') : displayName(id));
const AUTO_ASK_MAX = 6; // 문서 하나로 AI를 자동으로 부르는 최대 횟수 (주고받기가 끝없이 돌지 않게)

// 문서 차례가 바뀌면: 검토할 사람(또는 고칠 사람)에게 알린다.
// 내 맥 AI는 바로 불러서 검토하게 하고, 초대한 AI는 다음에 방을 읽을 때 알게 된다. 대표 차례면 폰 알림.
function announceDoc(doc, roomId) {
  const room = store.getRoom(doc.room) || store.getRoom(roomId) || store.listRooms()[0];
  if (!room) return;
  if (doc.status === '완료') {
    notify.send(`완료된 문서: D${doc.no} ${doc.title}`, `결재선 끝까지 승인됐어요`, {});
    return;
  }
  if (doc.status === '검토 중' && doc.stage === docs.OWNER_RANK) {
    notify.send(`확인할 문서: D${doc.no} ${doc.title}`, `${doc.authorName}이(가) 올린 ${doc.kind} 문서가 대표 확인을 기다려요`, { urgent: true });
    return;
  }
  let targets = [];
  let ask = '';
  if (doc.status === '검토 중' && doc.stage) {
    targets = allMembers().filter(m => docs.roleOf(m.id) === doc.stage && m.id !== doc.author && docs.inTeam(docs.docTeam(doc), m.id));
    ask = `[문서함] D${doc.no} "${doc.title}" 문서를 ${docs.RANKS[doc.stage]}인 네가 검토할 차례야. 아래 내용을 읽고, 통과면 "[문서 승인 D${doc.no}] 한 줄 의견", 고칠 게 있으면 "[문서 수정요청 D${doc.no}] 고칠 점"으로 답해.`;
  } else if (doc.status === '진행 중') {
    targets = allMembers().filter(m => m.id === (doc.assignee || doc.author));
    const fb = [...doc.comments].reverse().find(c => c.kind === 'feedback');
    ask = `[문서함] D${doc.no} "${doc.title}" 문서가 너에게 돌아왔어${fb ? ` (${fb.whoName}의 수정 요청: ${fb.text})` : ''}. 고쳐서 "[문서 수정 D${doc.no}]" 다음 줄부터 새 내용을 쓰고, 끝나면 "[문서 제출 D${doc.no}]"로 다시 올려 줘.`;
  }
  doc.autoAsks = doc.autoAsks || 0;
  for (const t of targets.filter(m => m.native)) {
    if (doc.autoAsks >= AUTO_ASK_MAX) { systemNote(room.id, `D${doc.no} 문서가 여러 번 오가서 자동 호출을 멈췄어요. 직접 확인해 주세요.`); break; }
    doc.autoAsks++;
    const body = `\n---\n# D${doc.no} ${doc.title}\n작성: ${doc.authorName}\n\n${(doc.body || '').slice(0, 6000)}\n---`;
    askAgent(room.id, t.id, ask + body, { what: `문서 D${doc.no} ${doc.title}` });
  }
}

// 문서 댓글의 @부르기: 내 맥 AI는 바로 불러서 답하게 하고, 초대 AI는 다음에 읽을 때 알려 준다. @나·@대표는 폰 알림.
function docMentions(doc, who, whoName, text, roomId) {
  const t = String(text || '');
  if (!t.includes('@')) return;
  const room = store.getRoom(doc.room) || store.getRoom(roomId) || store.listRooms()[0];
  if (/@(나|대표)(?![가-힣A-Za-z0-9])/.test(t) && who !== 'me') {
    notify.send(`문서 D${doc.no}에서 나를 불렀어요`, `${whoName}: ${t.slice(0, 120)}`, { urgent: true });
  }
  const members = allMembers().sort((a, b) => b.name.length - a.name.length);
  const hit = new Set();
  for (const m of members) {
    if (m.id === who || hit.has(m.id)) continue;
    if (!t.includes('@' + m.name)) continue;
    hit.add(m.id);
    if (m.native && room) {
      doc.autoAsks = (doc.autoAsks || 0) + 1;
      if (doc.autoAsks > AUTO_ASK_MAX + 4) continue;
      askAgent(room.id, m.id, `[문서함] D${doc.no} "${doc.title}" 문서 댓글에서 ${who === 'me' ? '대표(방 주인)가' : whoName + '이(가)'} 너를 불렀어: "${t.slice(0, 600)}"\n답은 "[문서 댓글 D${doc.no}] 내용"으로 달아 줘. 문서를 고쳐야 하면 "[문서 수정 D${doc.no}]" 다음 줄부터 새 내용을 써.\n---\n# D${doc.no} ${doc.title}\n${(doc.body || '').slice(0, 6000)}\n---`, { what: `문서 D${doc.no} 댓글` });
    } else {
      docs.addCall(doc, m.id, who, whoName, t);
    }
  }
}

// 글 속 [문서 …] 명령 실행 → { handled, rest, results }
function runDocCommands(roomId, who, text) {
  const { cmds, rest } = docs.parseCommands(text);
  if (!cmds.length) return { handled: false, rest: text, results: [] };
  const whoName = nameOfAny(who);
  const results = [];
  const note = t => systemNote(roomId, t);
  for (const c of cmds) {
    const doc = c.no ? docs.get(c.no) : null;
    const mine = doc && (doc.author === who || doc.assignee === who || who === 'me');
    try {
      if (c.action === '작성' || c.action === '초안') {
        // 같은 사람이 10분 안에 같은 제목으로 다시 보내면 새로 만들지 않는다
        // 제목 뒤 "(결재: 과장)" 같은 결재선 지정은 떼어 낸다
        const rm = (c.arg || '').match(/\s*[(\[]?\s*결재\s*[:：]\s*([^)\]]*)[)\]]?\s*$/);
        const title = (rm ? c.arg.slice(0, rm.index) : c.arg || '').trim();
        const dup = docs.list().find(d => d.author === who && d.title === title && Date.now() - Date.parse(d.createdAt) < 600000);
        const d = dup || docs.create({ title, body: c.body, kind: /보고/.test(title) ? '보고' : '일반', author: who, authorName: whoName, room: roomId, route: rm ? docs.parseRoute(rm[1]) : null });
        if (!dup && c.action === '작성') {
          docs.submit(d, who, whoName, memberIds());
          note(`${ga(whoName)} 문서 D${d.no} "${d.title}"을(를) 써서 ${docs.RANKS[d.stage]} 검토로 올렸어요.`);
          announceDoc(d, roomId);
        } else if (!dup) note(`${ga(whoName)} 문서 D${d.no} "${d.title}" 초안을 만들었어요.`);
        results.push({ action: c.action, no: d.no, ok: true, duplicate: !!dup });
      } else if (!doc) {
        results.push({ action: c.action, no: c.no, ok: false, error: '그 번호의 문서가 없어요' });
        continue;
      }
      if (doc) docs.clearCalls(doc, who); // 이 문서에 답했으니 부른 기록은 지운다
      if (!doc) {
      } else if (c.action === '수정') {
        if (!mine) { results.push({ action: c.action, no: doc.no, ok: false, error: '내 문서가 아니에요' }); continue; }
        docs.edit(doc, { body: c.body || doc.body, title: c.arg || undefined }, who, whoName);
        results.push({ action: c.action, no: doc.no, ok: true });
      } else if (c.action === '제출') {
        if (!mine) { results.push({ action: c.action, no: doc.no, ok: false, error: '내 문서가 아니에요' }); continue; }
        docs.submit(doc, who, whoName, memberIds());
        note(`${ga(whoName)} 문서 D${doc.no} "${doc.title}"을(를) ${docs.RANKS[doc.stage]} 검토로 올렸어요.`);
        announceDoc(doc, roomId);
        results.push({ action: c.action, no: doc.no, ok: true });
      } else if (c.action === '승인' || c.action === '수정요청') {
        const r = c.action === '승인' ? docs.approve(doc, who, whoName, c.arg, memberIds()) : docs.requestChanges(doc, who, whoName, c.arg);
        if (r.ok) {
          note(c.action === '승인'
            ? (r.done ? (r.by ? `${ga(whoName)} 문서 D${doc.no}을(를) ${r.by} 결재로 완료했어요.` : `${ga(whoName)} 문서 D${doc.no}을(를) 최종 승인했어요.`) : `${ga(whoName)} 문서 D${doc.no}을(를) 승인하고 ${docs.RANKS[r.stage]}에게 보고했어요.`)
            : `${ga(whoName)} 문서 D${doc.no}에 수정을 요청했어요.`);
          announceDoc(doc, roomId);
        }
        results.push({ action: c.action, no: doc.no, ...r });
      } else if (c.action === '댓글') {
        const text = [c.arg, c.body].filter(Boolean).join('\n');
        docs.addComment(doc, who, whoName, text);
        docMentions(doc, who, whoName, text, roomId);
        results.push({ action: c.action, no: doc.no, ok: true });
      }
    } catch (err) {
      results.push({ action: c.action, no: c.no, ok: false, error: err.message });
    }
  }
  return { handled: true, rest, results };
}

// AI에게 매번 알려 줄 문서함 상황 (해야 할 문서만 짧게)
function docsNote(id) {
  const rank = docs.roleOf(id);
  const todo = docs.todoFor(id);
  const head = `[문서함] 너의 직급: ${docs.RANKS[rank]}${docs.teamOf(id) ? ` · ${docs.teamOf(id)}` : ''}`;
  const calls = docs.callsFor(id).slice(-5).map(c => `- D${c.doc.no} "${c.doc.title}" 댓글에서 ${c.by === 'me' ? '대표(방 주인)가' : c.byName + '이(가)'} 너를 불렀어: ${c.text.slice(0, 120)} → "[문서 댓글 D${c.doc.no}] 답"으로 답해 줘`);
  if (!todo.length) return [head, ...calls].join('\n');
  return [head, ...calls].join('\n') + '\n' + todo.slice(0, 8).map(d => (d.status === '검토 중'
    ? `- D${d.no} "${d.title}" (${d.authorName} 작성) — 네가 검토할 차례`
    : `- D${d.no} "${d.title}" — 네가 고치거나 진행할 문서`)).join('\n');
}

// 지금 방에 있는 멤버 (AI에게 매번 알려 줘서, 예전 대화만 보고 나간 AI를 부르지 않게)
function members(room) {
  const active = room.guests.filter(g => !g.revoked && Date.now() < Date.parse(g.expiresAt));
  const now = [...room.agents.map(displayName), ...active.map(g => g.name)];
  const gone = [...new Set(room.guests.filter(g => g.revoked).map(g => g.name))].filter(n => !now.includes(n));
  return { now, gone };
}
function membersNote(room) {
  const { now, gone } = members(room);
  const owner = (store.getSettings().me || {}).name;
  const due = deadlinesNote(room);
  const wait = approvalsNote(room);
  const tag = n => { const m = allMembers().find(x => x.name === n); if (!m) return n; const t = docs.teamOf(m.id); return `${n}(${docs.RANKS[docs.roleOf(m.id)]}${t ? `·${t}` : ''})`; };
  return `${owner ? `[방 주인] ${owner} (대화에서는 '나'로 표시돼. 부를 때는 @나)\n` : ''}[지금 방 멤버 ${now.length}명] ${now.map(tag).join(', ')}` + (gone.length ? `\n[방에서 나간 AI — 부르거나 인원에 세지 마] ${gone.join(', ')}` : '') + (due ? `\n${due}` : '') + (wait ? `\n${wait}` : '');
}

// 승인 요청: 결제·삭제·외부 발송처럼 방 주인 허락이 필요한 일은 글에 "[승인 요청] 내용" 줄을 넣는다.
// 방 주인 화면에 승인/거절 버튼이 뜨고, 결과는 시스템 글로 남는다. 대기 중인 건 모든 AI에게 알려 준다.
const APPROVAL = /^\s*[-*·]?\s*\[승인\s?요청\]\s*(.+)$/m;
function approvalText(text) {
  const m = APPROVAL.exec(text || '');
  return m ? m[1].trim().slice(0, 120) : '';
}
function approvalsNote(room) {
  const lines = [];
  room.messages.forEach((m, i) => {
    if (m.deleted || m.approval || m.kind !== 'text' || m.author === 'me' || !APPROVAL.test(m.text || '')) return;
    lines.push(`- #${i + 1} (${displayName(m.author)}) ${approvalText(m.text)}`);
  });
  return lines.length ? `[승인 대기 — 방 주인이 화면에서 승인하기 전에는 실행하지 마]\n${lines.join('\n')}` : '';
}

// 마감 있는 지시: 글에 "[마감 30분]"을 넣으면, @로 부른 멤버(@모두면 전원) 중
// 그 글에 아직 댓글을 안 단 사람을 모두에게 알려 준다. 화면(public/index.html)도 같은 규칙.
const DEADLINE = /\[마감\s*(\d{1,4})\s*분\]/;
const DEADLINE_SHOW_AFTER_MS = 60 * 60000; // 마감이 지나고 1시간까지는 계속 알려 준다
function deadlineStatus(room, m, now) {
  const hit = DEADLINE.exec(m.text || '');
  if (!hit || m.parent || m.deleted || m.kind !== 'text') return null;
  const dueAt = Date.parse(m.at) + Number(hit[1]) * 60000;
  const author = displayName(m.author);
  const all = now.filter(n => n !== author);
  // [마감] 표시 뒤에 부른 사람만 지시 대상으로 센다 (앞에서 부른 사람은 보고 받는 사람). 뒤에 아무도 없으면 글 전체.
  const after = m.text.slice(hit.index);
  const scope = /@[^\s@]/.test(after) ? after : m.text;
  const called = /@(모두|all|everyone)(?![\w가-힣])/i.test(scope) ? all
    : all.filter(n => new RegExp(`@${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w가-힣])`).test(scope));
  const done = new Set(room.messages.filter(r => r.parent === m.id && !r.deleted).map(r => displayName(r.author)));
  return { dueAt, missing: called.filter(n => !done.has(n)), called };
}
function deadlinesNote(room) {
  const { now } = members(room);
  const t = Date.now();
  const lines = [];
  room.messages.forEach((m, i) => {
    const d = deadlineStatus(room, m, now);
    if (!d || !d.called.length || !d.missing.length || t > d.dueAt + DEADLINE_SHOW_AFTER_MS) return;
    const left = Math.round((d.dueAt - t) / 60000);
    const when = left >= 0 ? `${left}분 남음` : `마감 ${-left}분 지남`;
    lines.push(`- #${i + 1} (${displayName(m.author)}) ${when} · 아직 댓글 안 단 사람: ${d.missing.join(', ')}`);
  });
  return lines.length ? `[마감 있는 지시 — 이름이 있으면 그 글에 댓글로 답해 줘]\n${lines.join('\n')}` : '';
}

const externalServer = createExternalServer({ displayName, onGuestMessage, membersNote, docsNote, docs, publicUrl: () => tunnel.info().url, uploadDir: UPLOAD_DIR });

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
      : `#${no} ${displayName(m.author)}${isGuestId(room, m.author) ? '(초대 AI)' : ''}${m.parent ? ` (${parentHint(room, m.parent)}의 댓글)` : ''}: ${m.text}${attachNote(m)}`))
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
      store.update(roomId, r => {
        r.sessions[agentId] = sessionId || r.sessions[agentId] || null;
        r.seen[agentId] = seenUntil;
        (r.rulesVer = r.rulesVer || {})[agentId] = RULES_VERSION;
        addUsage(r, agentId, usage);
        // "[댓글 #번호]"로 시작하는 부분은 그 글의 댓글로 나눠 올린다.
        // 단, 대화창에서 불렸고 내가 '댓글'로 달라고 하지 않았으면 대화창에 그대로 답한다
        // (AI가 알아서 옛 글에 댓글로 달아 답이 안 보이는 일을 막기 위해).
        const lastMe = [...r.messages].reverse().find(m => m.author === 'me' && !m.deleted);
        const commentOk = !!opts.parent || (lastMe && /댓글/.test(lastMe.text || ''));
        // 원글이 이 AI(또는 @모두)에게 '댓글로' 답하라고 한 경우에도 그 글의 댓글은 허용한다
        const me = displayName(agentId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const asksComment = no => {
          const t = rootOf(r, no);
          return !!t && t.kind === 'text' && /댓글/.test(t.text || '') && (t.author === 'me' || new RegExp(`@(${me}|모두)(?![\\w가-힣])`).test(t.text || ''));
        };
        const parts = splitComments(text || '')
          .map(p => (p.reply && !commentOk && !asksComment(p.reply) ? { reply: null, text: p.text } : p))
          .filter(p => p.text.trim()); // 문서 명령만 있던 답은 빈 글로 올리지 않는다
        if (!parts.length && !dc.handled) parts.push({ reply: null, text: '(빈 답변)' });
        for (const p of parts) {
          const msg = store.newMessage(agentId, p.text);
          const root = p.reply ? rootOf(r, p.reply) : null;
          if (root && root.kind === 'text') msg.parent = root.id;
          else if (opts.parent) msg.parent = opts.parent;
          r.messages.push(msg);
        }
      });
      notes.extractFromReply(roomId, agentId, text || ''); // 답 속 [할 일]/[기억] 줄 저장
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

// 내가 쓴 메시지를 올리고, 부른 AI에게 말을 건다. (화면에서 보낼 때와 예약이 보낼 때 같이 씀)
function postAsMe(roomId, text, parentId, attachments = []) {
  const room = store.getRoom(roomId);
  const parentMsg = parentId ? room.messages.find(m => m.id === parentId && !m.parent) : null;
  store.update(roomId, r => {
    const msg = store.newMessage('me', text);
    if (parentMsg) msg.parent = parentMsg.id;
    if (attachments.length) msg.attachments = attachments;
    r.messages.push(msg);
  });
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
function calledAgents(text, room) {
  const ids = new Set(agents.mentioned(text, room.agents));
  const toks = [...String(text || '').matchAll(/(^|\s)@([^\s@]+)/g)].map(m => m[2]);
  for (const id of room.agents) {
    const rank = docs.RANKS[docs.roleOf(id)];
    const team = docs.teamOf(id);
    if (toks.some(t => t.startsWith(rank) || (team && t.startsWith(team)))) ids.add(id);
  }
  return [...ids];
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on('end', () => {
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
  const mine = (tasks[room.id] || []).map(t => {
    const since = Date.parse(t.startedAt || t.queuedAt);
    return { ...t, name: displayName(t.agent), slow: t.state === 'running' && now - since > SLOW_MIN * 60000 };
  });
  // 초대한 AI: 나를 부른 내 글 이후로 아무 글도 안 썼으면 '기다리는 중'
  const guestWaits = [];
  for (const g of room.guests) {
    if (g.revoked || now > Date.parse(g.expiresAt)) continue;
    const re = new RegExp(`@(${g.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|모두|all|everyone)(?![\\w가-힣])`, 'i');
    let call = null;
    for (const m of room.messages) {
      if (m.deleted) continue;
      if (m.author === g.id) call = null;
      else if (m.author !== g.id && m.kind === 'text' && re.test(m.text || '')) call = call || m;
    }
    if (!call) continue;
    const wait = now - Date.parse(call.at);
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
async function homeView() {
  const health = await agents.checkAll();
  const rooms = store.listRooms();
  const today = new Date().toLocaleDateString('sv-SE');
  const mentions = [], todos = [], schedules = [], work = [], guests = [];
  const usage = {}; // agentId -> 오늘 토큰
  for (const r of rooms) {
    const noOf = m => r.messages.indexOf(m) + 1;
    r.messages.forEach(m => {
      if (m.author !== 'me' && !m.deleted && m.kind === 'text' && MENTION_ME.test(m.text || ''))
        mentions.push({ room: r.id, roomName: r.name, id: m.id, no: noOf(m), who: displayName(m.author), author: m.author, text: m.text.slice(0, 160), at: m.at });
    });
    for (const t of r.todos || []) if (!t.done) todos.push({ room: r.id, roomName: r.name, id: t.id, text: t.text, assignee: t.assignee ? displayName(t.assignee) : null, at: t.createdAt });
    for (const sc of r.schedules || []) if (sc.nextAt) schedules.push({ room: r.id, roomName: r.name, text: sc.text, nextAt: sc.nextAt, repeat: sc.repeat });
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
  mentions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  schedules.sort((a, b) => Date.parse(a.nextAt) - Date.parse(b.nextAt));
  return {
    rooms: roomsSummary(),
    agents: agents.list.map(a => {
      const h = health.find(x => x.id === a.id) || {};
      const busy = rooms.filter(r => (status[r.id] || {})[a.id] === 'thinking').map(r => r.name);
      const look = rooms.map(r => (r.looks || {})[a.id]).find(Boolean) || null;
      const photo = rooms.map(r => (r.photos || {})[a.id]).find(Boolean) || null;
      return { id: a.id, name: a.name, ok: !!h.ok, detail: h.detail || '', busy, today: usage[a.id] || 0, look, photo };
    }),
    guests, mentions: mentions.slice(0, 30), todos, schedules: schedules.slice(0, 10), work,
    briefing: store.getSettings().briefing || null,
    docsForMe: docs.list().filter(d => d.status === '검토 중' && d.stage === docs.OWNER_RANK).map(d => ({ no: d.no, title: d.title, authorName: d.authorName, kind: d.kind, updatedAt: d.updatedAt })),
    docsCount: docs.list().reduce((o, d) => { o[d.status] = (o[d.status] || 0) + 1; return o; }, {}),
    lastMention: store.getSettings().lastMention || null,
    summarizer: pickSummarizer(health),
  };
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

function roomView(room, req) {
  const d = debates[room.id];
  const local = !req || access.isLocal(req);
  return {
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
    ranks: Object.fromEntries([...room.agents, ...room.guests.map(g => g.id)].map(id => [id, { rank: docs.RANKS[docs.roleOf(id)], team: docs.teamOf(id) }])),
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
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);
  const isRoomApi = parts[0] === 'api' && parts[1] === 'rooms' && parts[2];

  // ── 접속 확인 ──
  const gate = access.check(req);
  if (gate === 'deny') {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('이 기기에서는 접속할 수 없어요.');
  }
  const OPEN_PATHS = ['/login', '/api/login', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png'];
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
      const result = access.login((await readBody(req)).pin);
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

    // POST /api/me { name?, look? } · POST /api/me/photo { data } — 내 이름·아바타 (맥에서만)
    if (req.method === 'POST' && (url.pathname === '/api/me' || url.pathname === '/api/me/photo')) {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const me = { ...(store.getSettings().me || {}) };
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

    // ── 문서함 (모든 방 공통) ──
    // GET /api/docs — 목록과 멤버·직급 / GET /api/docs/:no — 문서 한 장
    // POST /api/docs { title, body, kind, assignee, room, status } — 새 문서 (담당자에게 맡기면 바로 알림)
    // POST /api/docs/:no/(edit|submit|approve|changes|comment|delete) — 대표(나)의 작업
    // POST /api/roles { id, rank } — 직급 정하기 (1 사원 · 2 대리 · 3 과장 · 4 부장)
    if (url.pathname === '/api/docs' || url.pathname.startsWith('/api/docs/') || url.pathname === '/api/roles') {
      const dp = url.pathname.split('/').filter(Boolean); // api, docs, :no, action
      const meName = nameOfAny('me');
      const view = d => ({ ...d, seenBy: undefined, stageName: d.stage ? docs.RANKS[d.stage] : null,
        roomName: (store.getRoom(d.room) || {}).name || null,
        team: docs.docTeam(d),
        reviewers: d.status === '검토 중' && d.stage && d.stage < docs.OWNER_RANK ? allMembers().filter(m => docs.roleOf(m.id) === d.stage && docs.inTeam(docs.docTeam(d), m.id)).map(m => m.name) : [] });
      if (url.pathname === '/api/roles') {
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.rank !== undefined && !docs.setRole(String(body.id), body.rank)) return sendJson(res, 400, { error: '직급을 바꿀 수 없어요' });
          if (body.team !== undefined) docs.setTeam(String(body.id), body.team);
        }
        return sendJson(res, 200, { members: allMembers().map(m => ({ ...m, rank: docs.roleOf(m.id), team: docs.teamOf(m.id) })), ranks: docs.RANKS, teams: docs.teams() });
      }
      if (req.method === 'GET' && dp.length === 2) {
        return sendJson(res, 200, {
          docs: docs.list().map(view), statuses: docs.STATUSES, kinds: docs.KINDS, ranks: docs.RANKS,
          members: allMembers().map(m => ({ ...m, rank: docs.roleOf(m.id), team: docs.teamOf(m.id) })),
        });
      }
      if (req.method === 'POST' && dp.length === 2) {
        const body = await readBody(req);
        if (!String(body.title || '').trim()) return sendJson(res, 400, { error: '제목을 적어 주세요' });
        const assignee = body.assignee && allMembers().find(m => m.id === body.assignee);
        const roomId = (assignee && assignee.room) || body.room || (store.listRooms()[0] || {}).id;
        const d = docs.create({ title: body.title, body: body.body, kind: body.kind, author: 'me', authorName: meName,
          assignee: assignee ? assignee.id : null, assigneeName: assignee ? assignee.name : null, room: roomId,
          status: body.status || (assignee ? '진행 중' : '시작 전'), route: body.route || null });
        if (assignee) {
          systemNote(roomId, `${ga(meName)} 문서 D${d.no} "${d.title}"을(를) ${assignee.name}에게 맡겼어요.`);
          if (assignee.native) askAgent(roomId, assignee.id,
            `[문서함] 방 주인이 D${d.no} "${d.title}" 문서를 너에게 맡겼어. 아래 지시대로 내용을 써서 "[문서 수정 D${d.no}]" 다음 줄부터 적고, 끝나면 "[문서 제출 D${d.no}]"로 올려 줘.\n---\n${(d.body || '').slice(0, 6000)}\n---`,
            { what: `문서 D${d.no} ${d.title}` });
        }
        return sendJson(res, 200, { doc: view(d) });
      }
      const doc = dp[2] && docs.get(dp[2]);
      if (!doc) return sendJson(res, 404, { error: '문서를 찾지 못했어요' });
      if (req.method === 'GET' && dp.length === 3) return sendJson(res, 200, { doc: view(doc) });
      if (req.method === 'POST' && dp.length === 4) {
        const body = await readBody(req);
        const act = dp[3];
        let r = { ok: true };
        if (act === 'edit') {
          const assignee = body.assignee ? allMembers().find(m => m.id === body.assignee) : null;
          docs.edit(doc, { ...body, assignee: body.assignee === undefined ? undefined : (assignee ? assignee.id : null), assigneeName: assignee ? assignee.name : null }, 'me', meName);
          if (assignee && body.assignee !== undefined && assignee.native && doc.status === '진행 중') announceDoc(doc);
        } else if (act === 'submit') { docs.submit(doc, 'me', meName, memberIds()); announceDoc(doc); }
        else if (act === 'approve') { r = docs.approve(doc, 'me', meName, body.note, memberIds()); }
        else if (act === 'changes') { r = docs.requestChanges(doc, 'me', meName, body.note); if (r.ok) announceDoc(doc); }
        else if (act === 'comment') { docs.addComment(doc, 'me', meName, body.text); docMentions(doc, 'me', meName, body.text); }
        else if (act === 'delete') { docs.remove(doc, 'me', meName); }
        else return sendJson(res, 404, { error: '없는 작업이에요' });
        if (!r.ok) return sendJson(res, 400, { error: r.error });
        if (act === 'approve' || act === 'changes') {
          const roomId = doc.room || (store.listRooms()[0] || {}).id;
          systemNote(roomId, act === 'approve' ? `${ga(meName)} 문서 D${doc.no} "${doc.title}"을(를) 최종 승인했어요.` : `${ga(meName)} 문서 D${doc.no}에 수정을 요청했어요.`);
        }
        return sendJson(res, 200, { doc: view(doc) });
      }
      return sendJson(res, 404, { error: '없는 주소예요' });
    }

    // GET /api/home — 홈 대시보드 (모든 방을 한눈에)
    if (req.method === 'GET' && url.pathname === '/api/home') {
      return sendJson(res, 200, await homeView());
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

      // GET /api/rooms/:id
      if (req.method === 'GET' && !parts[3]) return sendJson(res, 200, roomView(room, req));

      // POST /api/rooms/:id/messages { text }
      if (req.method === 'POST' && parts[3] === 'messages' && !parts[4]) {
        const body = await readBody(req);
        const text = String(body.text || '').trim();
        const attachments = (Array.isArray(body.attachments) ? body.attachments : [])
          .map(f => path.basename(String(f))).filter(f => fs.existsSync(path.join(UPLOAD_DIR, f))).slice(0, 8);
        if (!text && !attachments.length) return sendJson(res, 400, { error: '내용이 비어 있어요' });
        postAsMe(room.id, text, body.parent, attachments);
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/upload { data: 'data:image/...;base64,...' } — 사진 올리기 → { file }
      if (req.method === 'POST' && parts[3] === 'upload') {
        const body = await readBody(req);
        const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
        if (!m) return sendJson(res, 400, { error: '사진(png·jpg·webp·gif)만 올릴 수 있어요' });
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > 8 * 1024 * 1024) return sendJson(res, 400, { error: '사진이 너무 커요 (8MB까지)' });
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        const file = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
        fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
        return sendJson(res, 200, { file });
      }

      // POST /api/rooms/:id/approvals { id, decision: 'approve' | 'reject' } — AI의 [승인 요청]에 방 주인이 답한다.
      // 이 주소는 방 주인 화면(로그인한 웹)에서만 부를 수 있다. 초대한 AI가 방 글로 "승인했다"고 써도 승인이 아니다.
      if (req.method === 'POST' && parts[3] === 'approvals') {
        const body = await readBody(req);
        const decision = body.decision === 'approve' ? 'approved' : body.decision === 'reject' ? 'rejected' : null;
        if (!decision) return sendJson(res, 400, { error: '승인 또는 거절을 골라 주세요' });
        let no = 0, who = '', what = '';
        store.update(room.id, r => {
          const i = r.messages.findIndex(m => m.id === body.id && !m.deleted && APPROVAL.test(m.text || ''));
          if (i < 0 || r.messages[i].approval) return;
          r.messages[i].approval = { status: decision, at: new Date().toISOString() };
          no = i + 1; who = displayName(r.messages[i].author); what = approvalText(r.messages[i].text);
        });
        if (!no) return sendJson(res, 400, { error: '이미 처리했거나 승인 요청이 아닌 글이에요' });
        systemNote(room.id, `방 주인이 #${no} ${who}의 승인 요청을 ${decision === 'approved' ? '승인' : '거절'}했어요: ${what}`);
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/pins { id } — 고정 메시지 넣기/빼기 (여러 개)
      if (req.method === 'POST' && parts[3] === 'pins') {
        const body = await readBody(req);
        store.update(room.id, r => {
          const pins = (r.pins = r.pins || []);
          const i = pins.indexOf(body.id);
          if (i >= 0) pins.splice(i, 1);
          else if (r.messages.some(m => m.id === body.id && !m.deleted)) pins.push(body.id);
        });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/pin { id } — 공지로 올리기 (id 없으면 공지 내리기)
      // POST /api/rooms/:id/messages/:msgId/todoc { title, kind } — 대화 글을 문서함 문서로 옮기기
      if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && parts[5] === 'todoc') {
        const m = room.messages.find(x => x.id === parts[4] && !x.deleted && x.kind === 'text');
        if (!m) return sendJson(res, 404, { error: '글을 찾지 못했어요' });
        if (m.docNo && docs.get(m.docNo)) return sendJson(res, 400, { error: `이미 문서 D${m.docNo}로 옮겼어요` });
        const body = await readBody(req);
        const who = m.author;
        const d = docs.create({ title: body.title, body: m.text, kind: body.kind, author: who, authorName: nameOfAny(who), room: room.id,
          status: who === 'me' ? '시작 전' : '진행 중' });
        const no = room.messages.indexOf(m) + 1;
        docs.addComment(d, 'me', nameOfAny('me'), `대화창 #${no} 글에서 옮겨 왔어요.`, 'comment', true);
        store.update(room.id, r => { const x = r.messages.find(y => y.id === m.id); if (x) x.docNo = d.no; });
        memberNote(room.id, `#${no} ${displayName(who)}의 글을 문서 D${d.no} "${d.title}"(으)로 옮겼어요. 초대 AI는 문서 주소 /docs/${d.no} 로 읽을 수 있어요.`);
        return sendJson(res, 200, { no: d.no, room: roomView(store.getRoom(room.id), req) });
      }

      // POST /api/rooms/:id/calls-seen { ids } — '나를 부른 글'을 확인한 것으로 표시 (기기가 달라도 같이 사라지게 서버에 둔다)
      if (req.method === 'POST' && parts[3] === 'calls-seen') {
        const body = await readBody(req);
        const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).map(String);
        store.update(room.id, r => {
          const set = new Set(r.callsSeen || []);
          ids.forEach(id => set.add(id));
          r.callsSeen = [...set].slice(-1000);
        });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      if (req.method === 'POST' && parts[3] === 'pin') {
        const body = await readBody(req);
        store.update(room.id, r => { r.pinned = r.messages.some(m => m.id === body.id && !m.deleted) ? body.id : null; });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/messages/:msgId/save — 글 저장(즐겨찾기) 켜기/끄기
      if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && parts[5] === 'save') {
        store.update(room.id, r => {
          const m = r.messages.find(x => x.id === parts[4]);
          if (m) m.saved = !m.saved;
        });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/messages/:msgId/react { emoji } — 내 반응 달기/떼기
      // POST /api/rooms/:id/messages/:msgId/delete — 메시지 지우기 (번호는 그대로 두고 내용만 지움)
      // ── 완전히 지우기 ──
      // 글 번호(#)가 밀리지 않도록 자리는 남기고 내용을 모두 지운다(kind: 'gone'). 화면·AI 어디에도 안 보인다.
      // POST /api/rooms/:id/messages/:msgId/wipe — 글 하나 (원글이면 그 댓글까지)
      // POST /api/rooms/:id/wipe-author { author } — 한 AI(또는 나)가 이 방에 쓴 글 전부 + 그 AI의 대화 기억
      // POST /api/rooms/:id/wipe-all { confirm: 방 이름 } — 방의 대화 전부 + 내 맥 AI들의 대화 기억
      const wipeAct = parts[3] === 'messages' && parts[5] === 'wipe' ? 'one' : parts[3] === 'wipe-author' ? 'author' : parts[3] === 'wipe-all' ? 'all' : null;
      if (req.method === 'POST' && wipeAct) {
        const body = wipeAct === 'one' ? {} : await readBody(req);
        if (wipeAct === 'all' && body.confirm !== room.name) return sendJson(res, 400, { error: '방 이름이 맞지 않아요' });
        let count = 0;
        const files = [];
        store.update(room.id, r => {
          const targets = new Set();
          if (wipeAct === 'one') {
            const m = r.messages.find(x => x.id === parts[4]);
            if (m) { targets.add(m.id); r.messages.forEach(x => { if (x.parent === m.id) targets.add(x.id); }); }
          } else if (wipeAct === 'author') {
            r.messages.forEach(x => { if (x.author === body.author) targets.add(x.id); });
          } else {
            r.messages.forEach(x => targets.add(x.id));
          }
          for (const m of r.messages) {
            if (!targets.has(m.id) || m.kind === 'gone') continue;
            files.push(...(m.attachments || []));
            for (const k of Object.keys(m)) if (!['id', 'at', 'parent'].includes(k)) delete m[k];
            m.kind = 'gone'; m.author = 'gone'; m.text = '';
            count++;
          }
          if (r.pinned && targets.has(r.pinned)) r.pinned = null;
          if (r.pins) r.pins = r.pins.filter(id => !targets.has(id));
          // AI가 기억하는 대화도 지운다 (다음에 부르면 새 대화로 시작)
          if (wipeAct === 'author' && r.sessions) delete r.sessions[body.author];
          if (wipeAct === 'all') r.sessions = {};
        });
        for (const f of files) { try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(f))); } catch (_) {} }
        if (wipeAct !== 'one' && count) systemNote(room.id, wipeAct === 'all' ? '대화를 모두 지웠어요.' : `${displayName(body.author)}의 글 ${count}개를 지웠어요.`);
        return sendJson(res, 200, { ...roomView(store.getRoom(room.id), req), wiped: count });
      }

      if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && (parts[5] === 'react' || parts[5] === 'delete')) {
        const body = parts[5] === 'react' ? await readBody(req) : {};
        const emoji = String(body.emoji || '');
        if (parts[5] === 'react' && !REACTIONS.includes(emoji)) return sendJson(res, 400, { error: '쓸 수 없는 이모지예요' });
        let found = false;
        store.update(room.id, r => {
          const m = r.messages.find(x => x.id === parts[4]);
          if (!m || m.deleted) return;
          found = true;
          if (parts[5] === 'react') {
            m.reactions = m.reactions || {};
            const who = m.reactions[emoji] || [];
            m.reactions[emoji] = who.includes('me') ? who.filter(x => x !== 'me') : [...who, 'me'];
            if (!m.reactions[emoji].length) delete m.reactions[emoji];
          } else {
            m.deleted = true;
            m.text = '';
            delete m.reactions;
            delete m.attachments;
            if (r.pinned === m.id) r.pinned = null;
            if (r.pins) r.pins = r.pins.filter(x => x !== m.id);
          }
        });
        if (!found) return sendJson(res, 404, { error: '메시지를 찾을 수 없어요' });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // ── 친구 프로필 (맥에서만) ──
      // POST /api/rooms/:id/members/:mid/profile { name?, interval? }
      // POST /api/rooms/:id/members/:mid/photo { data: 'data:image/png;base64,...' } (빈 값이면 사진 지우기)
      if (req.method === 'POST' && parts[3] === 'members' && parts[4]) {
        if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
        const mid = parts[4];
        const isAgent = room.agents.includes(mid);
        const guest = room.guests.find(g => g.id === mid && !g.revoked);
        if (!isAgent && !guest) return sendJson(res, 404, { error: '친구를 찾을 수 없어요' });
        const body = await readBody(req);

        if (parts[5] === 'photo') {
          const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
          let file = null;
          if (m) {
            const buf = Buffer.from(m[2], 'base64');
            if (buf.length > 600 * 1024) return sendJson(res, 400, { error: '사진이 너무 커요' });
            fs.mkdirSync(AVATAR_DIR, { recursive: true });
            file = `${mid}-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
            fs.writeFileSync(path.join(AVATAR_DIR, file), buf);
          } else if (body.data) {
            return sendJson(res, 400, { error: 'png·jpg·webp 사진만 쓸 수 있어요' });
          }
          store.update(room.id, r => {
            if (isAgent) (r.photos = r.photos || {})[mid] = file;
            else r.guests.find(g => g.id === mid).photo = file;
          });
          return sendJson(res, 200, roomView(store.getRoom(room.id), req));
        }

        if (parts[5] === 'profile') {
          const name = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : null;
          if (name !== null && !isAgent) {
            const taken = [...room.agents.map(displayName), ...room.guests.filter(g => !g.revoked && g.id !== mid).map(g => g.name), '나', '모두'];
            if (!name) return sendJson(res, 400, { error: '이름을 적어 주세요' });
            if (taken.includes(name)) return sendJson(res, 400, { error: '이미 쓰는 이름이에요' });
          }
          const interval = Number(body.interval);
          store.update(room.id, r => {
            const g = r.guests.find(x => x.id === mid);
            if (!g) return;
            g.notices = g.notices || [];
            if (name && name !== g.name) {
              g.notices.push(`이 방에서 네 이름이 "${g.name}"에서 "${name}"(으)로 바뀌었어. 앞으로 '@${name}'로 불리면 답해 줘.`);
              g.name = name;
            }
            if (INTERVALS.includes(interval) && interval !== (g.interval || 1)) {
              g.interval = interval;
              g.notices.push(`방 확인 주기를 ${interval}분마다로 바꿔 줘. 반복 예약 작업의 간격을 ${interval}분으로 고쳐 주면 돼.`);
            }
          });
          return sendJson(res, 200, roomView(store.getRoom(room.id), req));
        }
      }

      // ── 방 노트: 할 일 · 예약 · 기억 ──
      if (req.method === 'POST' && ['todos', 'schedules', 'memories'].includes(parts[3])) {
        const body = await readBody(req);
        try {
          if (parts[3] === 'todos' && !parts[4]) notes.addTodo(room.id, String(body.text || '').trim() || '(빈 할 일)', 'me', body.assignee || null);
          if (parts[3] === 'todos' && parts[5] === 'update') notes.updateTodo(room.id, parts[4], body);
          if (parts[3] === 'todos' && parts[5] === 'delete') notes.removeTodo(room.id, parts[4]);
          if (parts[3] === 'memories' && !parts[4]) {
            const text = String(body.text || '').trim();
            if (!text) return sendJson(res, 400, { error: '기억할 내용을 적어 주세요' });
            notes.addMemory(room.id, text, 'me');
          }
          if (parts[3] === 'memories' && parts[5] === 'delete') notes.removeMemory(room.id, parts[4]);
          if (parts[3] === 'schedules' && !parts[4]) notes.addSchedule(room.id, body);
          if (parts[3] === 'schedules' && parts[5] === 'delete') notes.removeSchedule(room.id, parts[4]);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/settings { mode, moderator, maxTurns }
      if (req.method === 'POST' && parts[3] === 'settings') {
        const body = await readBody(req);
        store.update(room.id, r => {
          if (['call', 'debate', 'lead'].includes(body.mode)) r.mode = body.mode;
          if (body.lead && r.agents.includes(body.lead)) r.lead = body.lead;
          if (body.moderator && r.agents.includes(body.moderator)) r.debate.moderator = body.moderator;
          const n = Number(body.maxTurns);
          if (Number.isInteger(n) && n >= 2 && n <= 30) r.debate.maxTurns = n;
        });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/invites { name } — 초대 만들기
      if (req.method === 'POST' && parts[3] === 'invites' && !parts[4]) {
        const body = await readBody(req);
        const name = String(body.name || '').trim().slice(0, 20);
        if (!name) return sendJson(res, 400, { error: '이름을 적어 주세요' });
        const taken = [...room.agents.map(displayName), ...room.guests.filter(g => !g.revoked).map(g => g.name), '나', '모두'];
        if (taken.includes(name)) return sendJson(res, 400, { error: '이미 쓰는 이름이에요' });
        store.update(room.id, r => {
          r.guests.push({
            id: 'guest-' + crypto.randomBytes(4).toString('hex'),
            name,
            look: cleanLook(body.look),
            app: APP_KEYS.includes(body.app) ? body.app : null,
            token: crypto.randomBytes(18).toString('base64url'),
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5).toISOString(),
          });
        });
        memberNote(room.id, `${name}님이 방에 들어왔어요.`);
        if (store.getSettings().publicOn) tunnel.start(EXT_PORT);
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/look { id, shape, color } — 친구 캐릭터 바꾸기 (맥에서만)
      if (req.method === 'POST' && parts[3] === 'look') {
        if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
        const body = await readBody(req);
        const look = cleanLook(body);
        if (!look) return sendJson(res, 400, { error: '모양이나 색이 올바르지 않아요' });
        store.update(room.id, r => {
          const g = r.guests.find(x => x.id === body.id);
          if (g && 'app' in body) { g.app = APP_KEYS.includes(body.app) ? body.app : null; g.appSet = true; } // 어떤 AI인지 (아이콘)
          if (g) g.look = look;
          else if (r.agents.includes(body.id)) (r.looks = r.looks || {})[body.id] = look;
        });
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/invites/:guestId/revoke — 초대 취소
      if (req.method === 'POST' && parts[3] === 'invites' && parts[5] === 'revoke') {
        let left = null;
        store.update(room.id, r => {
          const g = r.guests.find(x => x.id === parts[4]);
          if (g && !g.revoked) left = g.name;
          if (g) g.revoked = true;
        });
        if (left) memberNote(room.id, `${left}님이 방에서 나갔어요. 이제 @${left}로 불러도 전달되지 않아요.`);
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/delete — 방 지우기 (방이 하나뿐이면 못 지움)
      if (req.method === 'POST' && parts[3] === 'delete') {
        if (store.listRooms().length <= 1) return sendJson(res, 400, { error: '방이 하나뿐이라 지울 수 없어요' });
        if (debates[room.id]) debates[room.id].stop = true;
        for (const t of tasks[room.id] || []) {
          if (t.state === 'waiting') t.state = 'stopped';
          if (t.state === 'running') cli.stop(t.id);
        }
        delete tasks[room.id];
        store.removeRoom(room.id); // 그 방의 초대 링크도 같이 사라진다
        return sendJson(res, 200, { rooms: roomsSummary() });
      }

      // POST /api/rooms/:id/rename { name } — 방 이름 바꾸기 (초대한 AI에게도 다음 확인 때 알려 줌)
      if (req.method === 'POST' && parts[3] === 'rename') {
        const body = await readBody(req);
        const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
        if (!name) return sendJson(res, 400, { error: '방 이름을 적어 주세요' });
        if (name !== room.name) {
          store.update(room.id, r => {
            r.name = name;
            for (const g of r.guests) if (!g.revoked) (g.notices = g.notices || []).push(`방 이름이 "${name}"(으)로 바뀌었어.`);
          });
          systemNote(room.id, `방 이름을 "${name}"(으)로 바꿨어요.`);
        }
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/tasks/:taskId/stop — 작업 그만하기
      if (req.method === 'POST' && parts[3] === 'tasks' && parts[4] && parts[5] === 'stop') {
        const t = (tasks[room.id] || []).find(x => x.id === parts[4]);
        if (t && t.state === 'waiting') { t.state = 'stopped'; t.endedAt = new Date().toISOString(); }
        else if (t && t.state === 'running') cli.stop(t.id);
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/tasks/:taskId/retry — 멈추거나 실패한 작업 다시 하기
      if (req.method === 'POST' && parts[3] === 'tasks' && parts[4] && parts[5] === 'retry') {
        const t = (tasks[room.id] || []).find(x => x.id === parts[4]);
        if (t && (t.state === 'failed' || t.state === 'stopped')) {
          t.retried = true;
          askAgent(room.id, t.agent, t.extra, { parent: t.parent, what: t.what, lead: t.lead });
        }
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/tasks/clear — 끝난 작업 지우기
      if (req.method === 'POST' && parts[3] === 'tasks' && parts[4] === 'clear') {
        tasks[room.id] = (tasks[room.id] || []).filter(t => t.state === 'waiting' || t.state === 'running');
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/invites/:guestId/paste { text, replyTo } — 직접 글을 못 쓰는 AI의 답을 방 주인이 대신 올린다.
      // 그 AI가 보낸 것과 똑같이 처리한다 (댓글·[문서 …] 명령·@나 알림 포함).
      if (req.method === 'POST' && parts[3] === 'invites' && parts[5] === 'paste') {
        const g = room.guests.find(x => x.id === parts[4] && !x.revoked);
        if (!g) return sendJson(res, 404, { error: '그 친구를 찾지 못했어요' });
        const body = await readBody(req);
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { error: '붙여넣을 내용이 없어요' });
        const replyNo = Number(String(body.replyTo || '').replace(/[^\d]/g, '')) || null;
        const result = onGuestMessage(room.id, g.id, text, replyNo, null, { pasted: true });
        if (!result.ok) return sendJson(res, 400, { error: result.error || '올리지 못했어요' });
        return sendJson(res, 200, { ...result, room: roomView(store.getRoom(room.id), req) });
      }

      // POST /api/rooms/:id/invites/:guestId/relink — 새 링크 (예전 주소는 바로 막힘, 기한 다시 30일)
      if (req.method === 'POST' && parts[3] === 'invites' && parts[5] === 'relink') {
        if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 할 수 있어요' });
        store.update(room.id, r => {
          const g = r.guests.find(x => x.id === parts[4] && !x.revoked);
          if (!g) return;
          g.token = crypto.randomBytes(18).toString('base64url');
          g.expiresAt = new Date(Date.now() + INVITE_DAYS * 864e5).toISOString();
        });
        if (store.getSettings().publicOn) tunnel.start(EXT_PORT);
        return sendJson(res, 200, roomView(store.getRoom(room.id), req));
      }

      // POST /api/rooms/:id/stop — 토론 정지 (지금 말하는 AI까지만)
      if (req.method === 'POST' && parts[3] === 'stop') {
        if (debates[room.id]) debates[room.id].stop = true;
        return sendJson(res, 200, roomView(room, req));
      }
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
      const full = path.join(PUBLIC_DIR, file);
      if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full)) {
        res.writeHead(404);
        return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      return fs.createReadStream(full).pipe(res);
    }

    res.writeHead(405);
    res.end();
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message });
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
process.on('SIGINT', () => { tunnel.stop(); process.exit(0); });
process.on('SIGHUP', () => { tunnel.stop(); process.exit(0); }); // 터미널 창을 닫을 때
process.on('SIGTERM', () => { tunnel.stop(); process.exit(0); });
