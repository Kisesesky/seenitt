// 문서함: 모든 방이 함께 쓰는 문서 (노션 비슷한 보고·결재용).
// - 문서는 data/docs.json 에 저장하고, 읽기 편하게 data/docs-md/D번호-제목.md 로도 남긴다.
// - 결재는 직급으로 자동: 작성자보다 한 단계 위 직급이 검토 → 그 위로 보고 → 마지막은 대표(나).
// - AI는 글 속 명령 줄로 문서를 다룬다:
//     [문서 작성] 제목        (다음 줄부터 내용. 바로 검토로 올라감)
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

const STATUSES = ['시작 전', '진행 중', '검토 중', '완료', '보류'];
const KINDS = ['일반', '보고', '개발요청', '회의록'];
const RANKS = { 1: '사원', 2: '대리', 3: '과장', 4: '부장', 5: '대표' };
const OWNER_RANK = 5;

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { db = { seq: 0, docs: [], roles: {} }; }
  db.roles = db.roles || {};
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
      `- 종류: ${doc.kind} · 상태: ${doc.status}${doc.stage ? ` (${RANKS[doc.stage]} 검토 차례)` : ''}`,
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

// 다음 검토 직급: 작성자(또는 현재 단계)보다 높은 직급 중 실제로 사람이 있는 가장 낮은 직급. 없으면 대표.
function nextStage(fromRank, memberIds) {
  const ranks = [...new Set(memberIds.map(roleOf))].filter(r => r > fromRank && r < OWNER_RANK).sort((a, b) => a - b);
  return ranks[0] || OWNER_RANK;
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

function create({ title, body = '', kind = '일반', author, authorName, assignee = null, assigneeName = null, room = null, status = '진행 중' }) {
  const d = load();
  const now = new Date().toISOString();
  const doc = {
    id: crypto.randomBytes(5).toString('hex'), no: ++d.seq,
    title: String(title || '').trim().slice(0, 120) || '제목 없음', body: String(body || '').slice(0, 30000),
    kind: KINDS.includes(kind) ? kind : '일반', status: STATUSES.includes(status) ? status : '진행 중',
    author, authorName, assignee, assigneeName, room, stage: null,
    createdAt: now, updatedAt: now, history: [], comments: [], seenBy: {},
  };
  d.docs.push(doc);
  touch(doc, author, authorName, '문서를 만들었어요');
  return doc;
}

function edit(doc, { title, body, kind, status, assignee, assigneeName }, who, whoName) {
  const changes = [];
  if (typeof title === 'string' && title.trim() && title.trim() !== doc.title) { doc.title = title.trim().slice(0, 120); changes.push('제목'); }
  if (typeof body === 'string' && body !== doc.body) { doc.body = body.slice(0, 30000); changes.push('내용'); }
  if (kind && KINDS.includes(kind) && kind !== doc.kind) { doc.kind = kind; changes.push('종류'); }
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
  doc.stage = nextStage(base, memberIds);
  touch(doc, who, whoName, `${RANKS[doc.stage]} 검토로 올렸어요`);
  return doc.stage;
}

// 지금 이 문서를 검토할 차례인지
function canReview(doc, who) {
  if (who === 'me') return doc.status === '검토 중';
  return doc.status === '검토 중' && doc.stage && roleOf(who) === doc.stage;
}

// 승인: 다음 단계로. 대표가 승인하면 완료.
function approve(doc, who, whoName, note, memberIds) {
  if (!canReview(doc, who)) return { ok: false, error: '지금 이 문서를 검토할 차례가 아니에요' };
  if (who === 'me' || doc.stage === OWNER_RANK) {
    doc.status = '완료'; doc.stage = null;
    touch(doc, who, whoName, '최종 승인했어요 (완료)', note);
    return { ok: true, done: true };
  }
  doc.stage = nextStage(doc.stage, memberIds);
  touch(doc, who, whoName, `승인하고 ${RANKS[doc.stage]}에게 보고했어요`, note);
  if (note) addComment(doc, who, whoName, note, 'comment', true);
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

// 이 멤버가 해야 할 문서: 검토 차례 / 수정 요청 받은 내 문서 / 내게 맡겨진 진행 중 문서
function todoFor(id) {
  return list().filter(d => canReview(d, id) && id !== 'me'
    || ((d.author === id || d.assignee === id) && d.status === '진행 중'));
}

// ── 글 속 문서 명령 ──
const CMD = /^\s*\[문서\s*(작성|초안|수정요청|수정|제출|승인|댓글)\s*(?:D?(\d+))?\]\s*(.*)$/;
function parseCommands(text) {
  const lines = String(text || '').split('\n');
  const cmds = [];
  const rest = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(CMD);
    if (m) {
      cur = { action: m[1], no: m[2] ? Number(m[2]) : null, arg: m[3].trim(), body: [] };
      cmds.push(cur);
    } else if (cur && ['작성', '초안', '수정'].includes(cur.action)) {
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
  STATUSES, KINDS, RANKS, OWNER_RANK,
  load, list, get, create, edit, submit, approve, requestChanges, addComment, remove,
  roleOf, setRole, nextStage, canReview, todoFor, parseCommands,
  roles: () => ({ ...load().roles }),
};
