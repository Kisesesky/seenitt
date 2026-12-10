// 문서함: 모든 방이 함께 쓰는 문서 (노션 비슷한 보고·결재용).
// - 문서는 data/docs.json 에 저장하고, 읽기 편하게 data/docs-md/D번호-제목.md 로도 남긴다.
// - 결재는 직급으로 자동: 작성자보다 한 단계 위 직급이 검토 → 그 위로 보고 → 마지막은 대표(나).
// - AI는 글 속 명령 줄로 문서를 다룬다:
//     [문서 작성] 제목        (다음 줄부터 내용. 바로 검토로 올라감. 제목 뒤 "(결재: 과장)"으로 결재선 지정)
//     [문서 초안] 제목        (내용, 검토 전 '진행 중'으로 둠)
//     [문서 수정 D3]          (다음 줄부터 새 내용)
//     [문서 제출 D3]          (진행 중인 문서를 검토로 올림)
//     [문서 승인 D3] 의견     (검토자가 통과 → 다음 단계로)
//     [문서 수정요청 D3] 의견 (작성자에게 되돌림)
//     [문서 댓글 D3] 내용

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'docs.json');
const MD_DIR = path.join(DATA, 'docs-md');
const IMPORT = path.join(DATA, 'docs-import.json');

const STATUSES = ['시작 전', '진행 중', '검토 중', '완료', '보류', '기각']; // 기각: 안 하기로 닫은 문서 (다시 제출 못 함)
// 폴더(= 문서의 kind). 기본 7개, 추가·이름 바꾸기·지우기는 대표만. AI는 새 폴더를 못 만든다.
const DEFAULT_FOLDERS = ['회의', '기획', '디자인', '코드', '보고', '개발요청', '일반'];
const KINDS = DEFAULT_FOLDERS; // 옛 이름 (읽기 전용 기본값)
const RANKS = { 1: '사원', 2: '대리', 3: '과장', 4: '부장', 5: '대표' };
const OWNER_RANK = 5;

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { db = { seq: 0, docs: [], roles: {} }; }
  db.roles = db.roles || {};
  db.teams = db.teams || {};
  // 폴더 도입: 회의록 → 회의, 목록에 없는 종류 → 일반 (한 번만)
  if (!Array.isArray(db.folders)) {
    db.folders = [...DEFAULT_FOLDERS];
    for (const doc of db.docs || []) doc.kind = doc.kind === '회의록' ? '회의' : db.folders.includes(doc.kind) ? doc.kind : '일반';
    save();
  }
  // data/docs-import.json 이 있으면 직급·팀을 한 번 가져오고 지운다 (서버가 꺼진 사이 일괄 설정용)
  try {
    const imp = JSON.parse(fs.readFileSync(IMPORT, 'utf8'));
    Object.assign(db.roles, imp.roles || {});
    for (const [id, t] of Object.entries(imp.teams || {})) { if (t) db.teams[id] = String(t).slice(0, 20); else delete db.teams[id]; }
    fs.unlinkSync(IMPORT);
    save();
  } catch (_) {}
  return db;
}
function save() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, FILE);
}
function mirror(doc) {
  try {
    fs.mkdirSync(MD_DIR, { recursive: true });
    for (const f of fs.readdirSync(MD_DIR)) if (f.startsWith(`D${doc.no}-`)) fs.unlinkSync(path.join(MD_DIR, f));
    if (doc.removed) return;
    const safe = doc.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40) || '문서';
    const lines = [
      `# D${doc.no} ${doc.title}`, '',
      `- 폴더: ${doc.kind} · 상태: ${doc.status}${doc.stage ? ` (${RANKS[doc.stage]} 검토 차례)` : ''}`,
      `- 작성: ${doc.authorName} · 담당: ${doc.assigneeName || '-'}`,
      `- 만든 때: ${doc.createdAt} · 고친 때: ${doc.updatedAt}`, '', doc.body || '', '', '## 기록',
      ...doc.history.map(h => `- ${h.at} ${h.whoName} ${h.action}${h.note ? `: ${h.note}` : ''}`),
      '', '## 댓글', ...doc.comments.map(c => `- ${c.at} ${c.whoName}${c.kind === 'feedback' ? ' (수정 요청)' : ''}: ${c.text}`),
    ];
    fs.writeFileSync(path.join(MD_DIR, `D${doc.no}-${safe}.md`), lines.join('\n'));
  } catch (_) {}
}

// ── 직급 ──
function roleOf(id) { return id === 'me' ? OWNER_RANK : (load().roles[id] || 1); }
function setRole(id, rank) {
  const r = Number(rank);
  if (id === 'me' || !(r >= 1 && r <= 4)) return false;
  load().roles[id] = r;
  save();
  return true;
}

// ── 팀 ── 팀이 있는 문서는 같은 팀(또는 팀 없는 공통 멤버, 예: 부장)만 검토한다.
function teamOf(id) { return id === 'me' ? null : (load().teams[id] || null); }
function setTeam(id, team) {
  if (id === 'me') return false;
  const t = String(team || '').trim().slice(0, 20);
  if (t) load().teams[id] = t; else delete load().teams[id];
  save();
  return true;
}
// 팀 이름이 바뀌거나 지워지면 소속 멤버도 따라간다 (지우면 '팀 없음')
function renameTeam(from, to) {
  const t = load().teams;
  for (const id of Object.keys(t)) if (t[id] === from) { if (to) t[id] = to; else delete t[id]; }
  save();
}
function docTeam(doc) { return teamOf(doc.author !== 'me' ? doc.author : doc.assignee); }
function inTeam(team, id) { return !team || !teamOf(id) || teamOf(id) === team; }

// 다음 검토 직급: 작성자(또는 현재 단계)보다 높은 직급 중 검토할 사람이 있는 가장 낮은 직급. 없으면 대표.
function nextStage(fromRank, memberIds, team = null) {
  const ranks = [...new Set(memberIds.filter(id => inTeam(team, id)).map(roleOf))].filter(r => r > fromRank && r < OWNER_RANK).sort((a, b) => a - b);
  return ranks[0] || OWNER_RANK;
}

// 결재선: doc.route가 있으면 그 직급들만 거친다 (예: [3] = 과장에서 끝, [5] = 대표만).
// 없으면 작성자보다 높은 직급을 모두 거쳐 대표까지. 사람이 없는 직급은 건너뛴다(대표는 항상 있음).
const RANK_BY_NAME = { 사원: 1, 대리: 2, 과장: 3, 부장: 4, 대표: 5 };
function cleanRoute(route) {
  if (!Array.isArray(route) || !route.length) return null;
  const r = [...new Set(route.map(Number).filter(n => n >= 2 && n <= 5))].sort((a, b) => a - b);
  return r.length ? r : null;
}
function parseRoute(text) {
  const names = String(text || '').match(/대리|과장|부장|대표/g) || [];
  return cleanRoute(names.map(n => RANK_BY_NAME[n]));
}
function nextFor(doc, fromRank, memberIds) {
  const team = docTeam(doc);
  if (!doc.route) return nextStage(fromRank, memberIds, team);
  const has = new Set(memberIds.filter(id => inTeam(team, id)).map(roleOf));
  return doc.route.find(r => r > fromRank && (r === OWNER_RANK || has.has(r))) || null;
}

// ── 문서 ──
function list() { return load().docs.filter(d => !d.removed); }
function get(ref) {
  const no = Number(String(ref).replace(/^D/i, ''));
  return load().docs.find(d => !d.removed && (d.id === ref || d.no === no)) || null;
}
function touch(doc, who, whoName, action, note) {
  doc.updatedAt = new Date().toISOString();
  doc.history.push({ at: doc.updatedAt, who, whoName, action, ...(note ? { note: String(note).slice(0, 500) } : {}) });
  save(); mirror(doc);
}

function folders() { const d = load(); return d.folders.includes('일반') ? d.folders : [...d.folders, '일반']; }
// 회의 폴더: 이름을 바꿔도 따라간다 (지우면 '일반'). !회의·회의 문서가 여기에 쌓인다
function meetingFolder() { const d = load(); const m = d.meeting || '회의'; return d.folders.includes(m) ? m : '일반'; }
// 대표만: 폴더 추가·이름 바꾸기·지우기. 이름을 바꾸면 문서도 따라가고, 지우면 그 문서는 '일반'으로
function badFolder(name, except = null) {
  const n = String(name || '').trim();
  if (!n) return '폴더 이름을 적어 주세요';
  if (n.length > 10 || /[\s:：()\[\]@#!]/.test(n)) return '폴더 이름은 띄어쓰기·괄호·기호 없이 10자까지예요';
  if (folders().some(f => f !== except && f === n)) return `"${n}" 폴더는 이미 있어요`;
  return null;
}
function folderOp(op, name, to) {
  const d = load();
  if (op === 'add') {
    const bad = badFolder(name); if (bad) return bad;
    const at = d.folders.indexOf('일반');
    if (at < 0) d.folders.push(name.trim()); else d.folders.splice(at, 0, name.trim());
  }
  else if (op === 'rename') {
    if (!d.folders.includes(name)) return '없는 폴더예요';
    if (name === '일반') return "'일반'은 바꿀 수 없어요";
    const bad = badFolder(to, name); if (bad) return bad;
    if ((d.meeting || '회의') === name) d.meeting = to.trim();
    d.folders = d.folders.map(f => (f === name ? to.trim() : f));
    for (const doc of d.docs) if (doc.kind === name) { doc.kind = to.trim(); mirror(doc); }
  } else if (op === 'remove') {
    if (!d.folders.includes(name)) return '없는 폴더예요';
    if (name === '일반') return "'일반'은 지울 수 없어요";
    d.folders = d.folders.filter(f => f !== name);
    for (const doc of d.docs) {
      if (doc.kind !== name) continue;
      doc.kind = '일반';
      doc.history.push({ at: new Date().toISOString(), who: 'me', whoName: '대표', action: `'${name}' 폴더를 지워서 '일반'으로 옮겼어요` });
      mirror(doc);
    }
  } else return '없는 작업이에요';
  save();
  return null;
}
function setSource(doc, msgId) { doc.source = msgId; save(); }
function saveDoc(doc) { save(); mirror(doc); }

function create({ title, body = '', kind = '일반', author, authorName, assignee = null, assigneeName = null, room = null, status = '진행 중', route = null, source = null }) {
  // AI가 직접 쓴 문서는 쓴 AI가 담당
  if (!assignee && author !== 'me') { assignee = author; assigneeName = authorName; }
  const d = load();
  const now = new Date().toISOString();
  const doc = {
    id: crypto.randomBytes(5).toString('hex'), no: ++d.seq,
    title: String(title || '').trim().slice(0, 120) || '제목 없음', body: String(body || '').slice(0, 30000),
    kind: folders().includes(kind) ? kind : '일반', status: STATUSES.includes(status) ? status : '진행 중',
    author, authorName, assignee, assigneeName, room, stage: null, route: cleanRoute(route), calls: [], source,
    createdAt: now, updatedAt: now, history: [], comments: [], seenBy: {},
  };
  d.docs.push(doc);
  touch(doc, author, authorName, '문서를 만들었어요');
  return doc;
}

function edit(doc, { title, body, kind, status, assignee, assigneeName, route }, who, whoName) {
  const changes = [];
  if (route !== undefined) {
    const r = cleanRoute(route);
    if (JSON.stringify(r) !== JSON.stringify(doc.route || null)) { doc.route = r; changes.push('결재선'); }
  }
  if (typeof title === 'string' && title.trim() && title.trim() !== doc.title) { doc.title = title.trim().slice(0, 120); changes.push('제목'); }
  if (typeof body === 'string' && body !== doc.body) { doc.body = body.slice(0, 30000); changes.push('내용'); }
  if (kind && folders().includes(kind) && kind !== doc.kind) { doc.kind = kind; changes.push(`폴더 → ${kind}`); }
  if (assignee !== undefined && assignee !== doc.assignee) { doc.assignee = assignee || null; doc.assigneeName = assigneeName || null; changes.push('담당'); }
  if (status && STATUSES.includes(status) && status !== doc.status) {
    doc.status = status; changes.push(`상태 → ${status}`);
    if (status !== '검토 중') doc.stage = null;
  }
  if (changes.length) touch(doc, who, whoName, `${changes.join(', ')}을(를) 바꿨어요`);
  return changes.length > 0;
}

// 검토로 올리기 (작성자·담당자)
function submit(doc, who, whoName, memberIds) {
  // 대표(나)가 쓴 문서는 담당 AI의 직급부터 올라간다
  const ranks = [doc.author !== 'me' && roleOf(doc.author), doc.assignee && roleOf(doc.assignee), who !== 'me' && roleOf(who)].filter(Boolean);
  const base = ranks.length ? Math.max(...ranks) : OWNER_RANK;
  doc.status = '검토 중';
  doc.stage = nextFor(doc, base, memberIds) || OWNER_RANK;
  touch(doc, who, whoName, `${RANKS[doc.stage]} 검토로 올렸어요`);
  return doc.stage;
}

// 지금 이 문서를 검토할 차례인지
function canReview(doc, who) {
  if (who === 'me') return doc.status === '검토 중';
  return doc.status === '검토 중' && doc.stage && roleOf(who) === doc.stage && inTeam(docTeam(doc), who);
}

// 승인: 다음 단계로. 대표가 승인하면 완료.
function approve(doc, who, whoName, note, memberIds) {
  if (!canReview(doc, who)) return { ok: false, error: '지금 이 문서를 검토할 차례가 아니에요' };
  if (who === 'me' || doc.stage === OWNER_RANK) {
    doc.status = '완료'; doc.stage = null;
    touch(doc, who, whoName, '최종 승인했어요 (완료)', note);
    return { ok: true, done: true };
  }
  const next = nextFor(doc, doc.stage, memberIds);
  if (!next) { // 결재선의 마지막 직급이 승인 → 완료
    const by = RANKS[doc.stage];
    doc.status = '완료'; doc.stage = null;
    touch(doc, who, whoName, `${by} 결재로 완료했어요`, note);
    if (note) addComment(doc, who, whoName, note, 'approval', true);
    return { ok: true, done: true, by };
  }
  doc.stage = next;
  touch(doc, who, whoName, `승인하고 ${RANKS[doc.stage]}에게 보고했어요`, note);
  if (note) addComment(doc, who, whoName, note, 'approval', true);
  return { ok: true, stage: doc.stage };
}

// 수정 요청: 작성자(담당자)에게 되돌림
function requestChanges(doc, who, whoName, note) {
  if (!canReview(doc, who)) return { ok: false, error: '지금 이 문서를 검토할 차례가 아니에요' };
  doc.status = '진행 중'; doc.stage = null;
  touch(doc, who, whoName, '수정을 요청했어요', note);
  if (note) addComment(doc, who, whoName, note, 'feedback', true);
  return { ok: true };
}

// 기각: 검토할 차례인 사람(또는 대표)이 사유를 적고 닫는다. 대표만 '진행 중'으로 되살릴 수 있다.
function reject(doc, who, whoName, reason) {
  const why = String(reason || '').trim();
  if (who !== 'me' && !canReview(doc, who)) return { ok: false, error: '지금 이 문서를 검토할 차례가 아니에요' };
  if (doc.status === '기각') return { ok: false, error: '이미 기각된 문서예요' };
  if (!why) return { ok: false, error: '기각 사유를 적어 주세요' };
  doc.status = '기각'; doc.stage = null;
  touch(doc, who, whoName, '문서를 기각했어요', why);
  addComment(doc, who, whoName, `기각 사유: ${why}`, 'feedback', true);
  return { ok: true };
}
function reopen(doc, who, whoName) {
  if (who !== 'me') return { ok: false, error: '기각된 문서는 대표만 되살릴 수 있어요' };
  if (doc.status !== '기각') return { ok: false, error: '기각된 문서가 아니에요' };
  doc.status = '진행 중'; doc.stage = null;
  touch(doc, who, whoName, '기각된 문서를 다시 진행으로 돌렸어요');
  return { ok: true };
}

function addComment(doc, who, whoName, text, kind = 'comment', quiet = false) {
  const t = String(text || '').trim().slice(0, 4000);
  if (!t) return null;
  const c = { id: crypto.randomBytes(4).toString('hex'), who, whoName, text: t, kind, at: new Date().toISOString() };
  doc.comments.push(c);
  if (!quiet) touch(doc, who, whoName, '댓글을 달았어요');
  else { save(); mirror(doc); }
  return c;
}

function remove(doc, who, whoName) {
  doc.removed = true;
  touch(doc, who, whoName, '문서를 지웠어요');
}

// 회수: 아직 아무도 검토·댓글·승인하지 않은 자기 문서는 쓴 사람이 바로 내린다.
// 지우지 않고 '회수됨'으로 숨기며, 대표가 문서함에서 되살릴 수 있다.
function reviewedByOthers(doc) {
  return doc.history.some(h => h.who !== doc.author && h.who !== doc.assignee)
    || doc.comments.some(c => c.who !== doc.author && c.who !== doc.assignee);
}
function withdraw(doc, who, whoName) {
  if (doc.author !== who) return { ok: false, error: '네가 쓴 문서만 회수할 수 있어요' };
  if (doc.status === '완료') return { ok: false, error: '완료된 문서는 회수할 수 없어요. [문서 삭제 D번호]로 요청해 줘' };
  if (reviewedByOthers(doc)) return { ok: false, error: '이미 다른 멤버가 보거나 댓글을 단 문서라 회수할 수 없어요. [문서 삭제 D번호]로 요청해 줘' };
  doc.removed = true;
  doc.withdrawn = { who, whoName, at: new Date().toISOString() };
  touch(doc, who, whoName, '문서를 회수했어요');
  return { ok: true };
}
function restore(doc, who, whoName) {
  doc.removed = false;
  delete doc.withdrawn;
  touch(doc, who, whoName, '회수된 문서를 되살렸어요');
}
function withdrawnList() { return load().docs.filter(d => d.removed && d.withdrawn); }
function getWithdrawn(ref) { const no = Number(ref); return load().docs.find(d => d.removed && d.withdrawn && (d.id === ref || d.no === no)) || null; }

// 삭제 요청: AI는 문서를 바로 지우지 못하고, 대표(나)가 승인해야 지워진다.
function requestDelete(doc, who, whoName, reason) {
  doc.deleteRequest = { who, whoName, reason: String(reason || '').slice(0, 300), at: new Date().toISOString() };
  touch(doc, who, whoName, '삭제를 요청했어요', reason);
}
function rejectDelete(doc, who, whoName, note) {
  if (!doc.deleteRequest) return;
  const by = doc.deleteRequest.whoName;
  delete doc.deleteRequest;
  touch(doc, who, whoName, `${by}의 삭제 요청을 거절했어요`, note);
}

// 댓글에서 @부른 기록: 초대 AI는 다음에 읽을 때 알게 되고, 그 문서에 답하면 지운다
function addCall(doc, id, by, byName, text, route = null) {
  doc.calls = (doc.calls || []).filter(c => c.id !== id);
  doc.calls.push({ id, by, byName, text: String(text).slice(0, 300), at: new Date().toISOString(), ...(route ? { route } : {}) });
  save();
}
function clearCalls(doc, id) {
  if (!(doc.calls || []).some(c => c.id === id)) return;
  doc.calls = doc.calls.filter(c => c.id !== id);
  save();
}
function callsFor(id) {
  return list().flatMap(d => (d.calls || []).filter(c => c.id === id).map(c => ({ doc: d, ...c })));
}

// 이 멤버가 해야 할 문서: 검토 차례 / 수정 요청 받은 내 문서 / 내게 맡겨진 진행 중 문서
function todoFor(id) {
  return list().filter(d => canReview(d, id) && id !== 'me'
    || ((d.author === id || d.assignee === id) && d.status === '진행 중'));
}

// ── 글 속 문서 명령 ──
const CMD = /^\s*\[문서\s*(작성|초안|수정요청|수정|제출|승인|댓글|삭제요청|삭제|회수|기각)\s*(?:D?(\d+))?\]\s*(.*)$/;
function parseCommands(text, { multiline = false } = {}) { // multiline: 댓글도 다음 줄부터 끝까지 (서버가 옮겨 줄 때)
  const lines = String(text || '').split('\n');
  const cmds = [];
  const rest = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(CMD);
    if (m) {
      cur = { action: m[1], no: m[2] ? Number(m[2]) : null, arg: m[3].trim(), body: [] };
      cmds.push(cur);
    } else if (cur && (['작성', '초안', '수정'].includes(cur.action) || (multiline && cur.action === '댓글'))) {
      cur.body.push(line); // 작성·수정은 다음 줄부터 끝까지가 내용
    } else {
      cur = null;
      rest.push(line);
    }
  }
  for (const c of cmds) c.body = c.body.join('\n').trim();
  return { cmds, rest: rest.join('\n').trim() };
}

module.exports = {
  STATUSES, KINDS, RANKS, OWNER_RANK, folders, meetingFolder, folderOp, setSource, saveDoc,
  load, list, get, create, edit, submit, approve, requestChanges, addComment, remove,
  roleOf, setRole, teamOf, setTeam, renameTeam, docTeam, inTeam, nextStage, nextFor, canReview, todoFor, parseCommands, parseRoute, cleanRoute,
  addCall, clearCalls, callsFor, requestDelete, rejectDelete, reject, reopen, withdraw, restore, withdrawnList, getWithdrawn,
  roles: () => ({ ...load().roles }),
  teams: () => [...new Set(Object.values(load().teams))].sort(),
};
