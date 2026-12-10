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

const DATA = process.env.SEENIT_DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'docs.json');
const MD_DIR = path.join(DATA, 'docs-md');
const IMPORT = path.join(DATA, 'docs-import.json');

const STATUSES = ['시작 전', '진행 중', '검토 중', '완료', '보류', '기각', '공유', '참고', '안건']; // 기각: 안 하기로 닫은 문서, 공유·참고·안건: 결재 없는 문서
const NO_APPROVAL = new Set(['공유', '참고', '안건']);
let revSeq = 1;
// 폴더(= 문서의 kind). 기본 7개, 추가·이름 바꾸기·지우기는 대표만. AI는 새 폴더를 못 만든다.
const DEFAULT_FOLDERS = ['회의', '기획', '디자인', '개발', '보고', '개발요청', '일반'];
const KINDS = DEFAULT_FOLDERS; // 옛 이름 (읽기 전용 기본값)
// 직급: 대표(5)만 고정. 나머지는 db.rankList 순서가 서열(낮음 → 높음)이고 id는 안 바뀐다
// (예전 1~4 = 사원·대리·과장·부장 그대로, 새 직급은 6부터). 문서의 stage·route·멤버 roles는 이 id를 쓴다.
// RANKS(id → 이름)는 같은 객체를 고쳐 쓰므로 다른 모듈의 docs.RANKS도 늘 최신.
const OWNER_RANK = 5;
const RANKS = { 1: '사원', 2: '대리', 3: '과장', 4: '부장', 5: '대표' };
const DEFAULT_RANKS = [{ id: 1, name: '사원', direct: false }, { id: 2, name: '대리', direct: false }, { id: 3, name: '과장', direct: true }, { id: 4, name: '부장', direct: true }];

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { db = { seq: 0, docs: [], roles: {} }; }
  db.roles = db.roles || {};
  db.teams = db.teams || {};
  if (!Array.isArray(db.rankList) || !db.rankList.length) db.rankList = DEFAULT_RANKS.map(r => ({ ...r }));
  db.rankSeq = Math.max(db.rankSeq || 5, ...db.rankList.map(r => r.id));
  db.rankLabels = db.rankLabels || {}; // 팀 → { 직급 id: 팀에서 부르는 이름 }
  db.directOver = db.directOver || {}; // 멤버 → true/false (직급 기본값보다 우선)
  db.order = Array.isArray(db.order) ? db.order : []; // 같은 팀·같은 직급 안의 검토 순서
  syncRanks();
  // 폴더 도입: 회의록 → 회의, 목록에 없는 종류 → 일반 (한 번만)
  if (!Array.isArray(db.folders)) {
    db.folders = [...DEFAULT_FOLDERS];
    for (const doc of db.docs || []) doc.kind = doc.kind === '회의록' ? '회의' : db.folders.includes(doc.kind) ? doc.kind : '일반';
    save();
  }
  if ((db.docs || []).some(doc => typeof doc.source === 'string')) {
    for (const doc of db.docs) if (typeof doc.source === 'string') doc.source = sourceOf(doc.source, doc.room);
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
  revSeq++;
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
function syncRanks() {
  for (const k of Object.keys(RANKS)) delete RANKS[k];
  for (const r of db.rankList) RANKS[r.id] = r.name;
  RANKS[OWNER_RANK] = '대표';
}
function rankList() { return load().rankList; }
const lowestRank = () => rankList()[0].id;
// 서열 값: 목록 순서(1부터). 대표는 맨 위. 모르는 id는 맨 아래
function lv(rank) { if (Number(rank) === OWNER_RANK) return 1e6; const i = rankList().findIndex(r => r.id === Number(rank)); return i + 1; }
function roleOf(id) {
  if (id === 'me') return OWNER_RANK;
  const r = load().roles[id];
  return r && RANKS[r] ? r : lowestRank();
}
function setRole(id, rank) {
  const r = Number(rank);
  if (id === 'me' || !rankList().some(x => x.id === r)) return false;
  load().roles[id] = r;
  save();
  return true;
}
// 팀에서 부르는 직급 이름 (없으면 기본 이름)
function rankLabel(rank, team) { const t = team && load().rankLabels[team]; return (t && t[rank]) || RANKS[rank] || ''; }
function labelOf(id) { return rankLabel(roleOf(id), teamOf(id)); }
// @로 이 멤버를 부를 수 있는 묶음 이름: 기본 직급 이름 · 팀 호칭 · 팀
function groupNames(id) { return [...new Set([RANKS[roleOf(id)], labelOf(id), teamOf(id)].filter(Boolean))]; }
// 쓸 수 없는 이름(직급·팀 호칭과 겹치는지 검사용)
function rankNames() { return [...new Set([...Object.values(RANKS), ...Object.values(load().rankLabels).flatMap(t => Object.values(t))])]; }
// 지시·명령(! / 등) 권한: 개인 설정 > 직급 기본값. 대표는 늘 가능
function canDirect(id) {
  if (id === 'me') return true;
  const o = load().directOver[id];
  if (typeof o === 'boolean') return o;
  const r = rankList().find(x => x.id === roleOf(id));
  return !!(r && r.direct);
}
// 보고 체계: 지시 권한이 없는 직급(사원·대리)은 '지시 권한이 있는 가장 낮은 직급'(과장)까지만 부를 수 있다.
// 그보다 위(부장 등)는 과장을 거친다. 대표(@나)·같은 직급 이하는 언제나 가능. (먼저 불린 글에 답하는 예외는 부르는 쪽에서 본다)
function mayCall(author, callee) {
  if (author === 'me' || callee === 'me' || canDirect(author)) return true;
  const mgr = rankList().find(r => r.direct);
  if (!mgr) return true;
  return lv(roleOf(callee)) <= lv(mgr.id);
}
// 사원·대리가 거쳐야 할 사람: 같은 팀(없으면 전체)의 그 '과장' 직급 멤버
function managersFor(author, memberIds) {
  const mgr = rankList().find(r => r.direct);
  if (!mgr) return [];
  return memberIds.filter(id => id !== 'me' && roleOf(id) === mgr.id && inTeam(teamOf(author), id)).sort((a, b) => orderIndex(a) - orderIndex(b));
}
function setDirect(id, value) {
  if (id === 'me') return false;
  if (value === null || value === undefined) delete load().directOver[id]; else load().directOver[id] = !!value;
  save();
  return true;
}
// 직급 목록 바꾸기 (대표만): add · rename · move · remove · direct · label
// names: 겹치면 안 되는 이름 검사 함수 (멤버·팀·예약어) → 오류 문구 | null
function rankOp({ op, id, name, dir, to, value, team }, badName) {
  const d = load();
  const list = d.rankList;
  const r = list.find(x => x.id === Number(id));
  const clean = s => String(s || '').trim();
  const nameErr = (n, except) => {
    if (!n || n.length > 8 || /[\s@#[\]()]/.test(n)) return '직급 이름은 띄어쓰기·@·#·괄호 없이 8자까지예요';
    if (n === '대표' || list.some(x => x.name === n && x.id !== except)) return `"${n}" 직급은 이미 있어요`;
    return badName ? badName(n) : null;
  };
  if (op === 'add') {
    const n = clean(name); const e = nameErr(n); if (e) return e;
    list.splice(Math.min(1, list.length), 0, { id: ++d.rankSeq, name: n, direct: false }); // 맨 아래 직급 바로 위 (↑↓로 옮김)
  } else if (!r) return '없는 직급이에요';
  else if (op === 'rename') {
    const n = clean(name); const e = nameErr(n, r.id); if (e) return e;
    r.name = n;
  } else if (op === 'move') {
    const i = list.indexOf(r); const j = dir === 'up' ? i + 1 : i - 1; // up = 더 높게
    if (j < 0 || j >= list.length) return null;
    const oldLv = rank => (Number(rank) === OWNER_RANK ? 1e6 : list.findIndex(x => x.id === Number(rank)) + 1);
    const oldRanks = new Map(list.map(x => [x.id, oldLv(x.id)]));
    [list[i], list[j]] = [list[j], list[i]];
    const valid = new Set([...list.map(x => x.id), OWNER_RANK]);
    for (const doc of d.docs) {
      if (doc.removed || !Array.isArray(doc.route) || !doc.route.length) continue;
      if (doc.status === '검토 중' && doc.stage) {
        const curOld = oldRanks.get(doc.stage) || (doc.stage === OWNER_RANK ? 1e6 : 0);
        const curNew = lv(doc.stage);
        // 이미 지난 단계가 새 서열에서 현재 단계 위로 올라왔으면 빼고, 남은 단계는 새 서열 순으로 재정렬
        const kept = doc.route.map(Number).filter(x => valid.has(x) && ((oldRanks.get(x) || (x === OWNER_RANK ? 1e6 : 0)) >= curOld || lv(x) < curNew));
        const sorted = [...new Set(kept)].sort((a, b) => lv(a) - lv(b));
        doc.route = sorted.length ? sorted : null;
      } else {
        doc.route = cleanRoute(doc.route);
      }
    }
  } else if (op === 'direct') r.direct = !!value;
  else if (op === 'label') {
    const t = clean(team); if (!t) return '팀을 골라 주세요';
    const n = clean(name);
    d.rankLabels[t] = d.rankLabels[t] || {};
    if (!n || n === r.name) delete d.rankLabels[t][r.id];
    else { const e = nameErr(n, r.id); if (e) return e; d.rankLabels[t][r.id] = n; }
  } else if (op === 'remove') {
    if (list.length <= 1) return '직급은 하나는 남아야 해요';
    const into = list.find(x => x.id === Number(to) && x.id !== r.id);
    if (!into) return '지울 직급의 멤버·문서를 옮길 직급을 골라 주세요';
    list.splice(list.indexOf(r), 1);
    for (const k of Object.keys(d.roles)) if (d.roles[k] === r.id) d.roles[k] = into.id;
    for (const doc of d.docs) {
      if (doc.stage === r.id) doc.stage = into.id;
      if (Array.isArray(doc.route)) doc.route = cleanRoute(doc.route.map(x => (x === r.id ? into.id : x)));
    }
    for (const t of Object.values(d.rankLabels)) delete t[r.id];
  } else return '없는 작업이에요';
  syncRanks();
  save();
  return null;
}
// 같은 팀·같은 직급 안의 검토 순서 (조직 화면에서 ↑↓)
function moveOrder(id, dir, ids) {
  const d = load();
  const order = [...new Set([...d.order.filter(x => ids.includes(x)), ...ids])];
  const i = order.indexOf(id); const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  d.order = order;
  save();
}
const orderIndex = id => { const i = load().order.indexOf(id); return i < 0 ? 1e6 : i; };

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
  const d = load();
  const t = d.teams;
  for (const id of Object.keys(t)) if (t[id] === from) { if (to) t[id] = to; else delete t[id]; }
  if (d.rankLabels[from]) { if (to) d.rankLabels[to] = d.rankLabels[from]; delete d.rankLabels[from]; }
  save();
}
function docTeam(doc) { return teamOf(doc.author !== 'me' ? doc.author : doc.assignee); }
function inTeam(team, id) { return !team || !teamOf(id) || teamOf(id) === team; }

// 다음 검토 직급: 작성자(또는 현재 단계)보다 높은 직급 중 검토할 사람이 있는 가장 낮은 직급. 없으면 대표.
function nextStage(fromRank, memberIds, team = null) {
  const ranks = [...new Set(memberIds.filter(id => inTeam(team, id)).map(roleOf))].filter(r => lv(r) > lv(fromRank) && r !== OWNER_RANK).sort((a, b) => lv(a) - lv(b));
  return ranks[0] || OWNER_RANK;
}
// 이 단계에서 검토할 사람들 (같은 팀·같은 직급, 정한 순서대로). 작성자는 빼고
function stageReviewers(doc, rank, memberIds) {
  if (rank === OWNER_RANK) return [];
  const team = docTeam(doc);
  return memberIds.filter(id => id !== 'me' && id !== doc.author && roleOf(id) === rank && inTeam(team, id)).sort((a, b) => orderIndex(a) - orderIndex(b));
}
// 단계를 정하면서 같은 직급이 여러 명이면 순서대로 한 명씩 (예: 과장 제미나이 → 과장 안티그랩)
function clearStage(doc) { doc.stage = null; delete doc.stageWho; delete doc.stageQueue; }
function setStage(doc, rank, memberIds) {
  doc.stage = rank;
  const q = memberIds ? stageReviewers(doc, rank, memberIds) : [];
  if (q.length > 1) { doc.stageWho = q[0]; doc.stageQueue = q.slice(1); } else { delete doc.stageWho; delete doc.stageQueue; }
}

// 결재선: doc.route가 있으면 그 직급들만 거친다 (예: [3] = 과장에서 끝, [5] = 대표만).
// 없으면 작성자보다 높은 직급을 모두 거쳐 대표까지. 사람이 없는 직급은 건너뛴다(대표는 항상 있음).
function cleanRoute(route) {
  if (!Array.isArray(route) || !route.length) return null;
  const ok = new Set([...rankList().slice(1).map(r => r.id), OWNER_RANK]); // 맨 아래 직급은 결재자가 아님
  const r = [...new Set(route.map(Number).filter(n => ok.has(n)))].sort((a, b) => lv(a) - lv(b));
  return r.length ? r : null;
}
// "(결재: 없음)" 판별
function isNoApprovalRoute(text) {
  return /^(없음|결재\s*없음|none)$/i.test(String(text || '').trim());
}
// "(결재: 과장 부장)" → 직급 id들. 팀 호칭(예: 매니저)도 알아듣는다
function parseRoute(text) {
  const s = String(text || '');
  if (isNoApprovalRoute(s)) return null;
  const names = [['대표', OWNER_RANK], ...rankList().map(r => [r.name, r.id]), ...Object.values(load().rankLabels).flatMap(t => Object.entries(t).map(([k, v]) => [v, Number(k)]))];
  return cleanRoute(names.filter(([n]) => n && s.includes(n)).map(([, id]) => id));
}
// 결재선을 정할 수 있는 사람: 대표와 지시 권한이 있는 멤버만 (사원·대리가 중간 결재를 건너뛰지 못하게)
function routeAllowed(doc) { return !doc.author || doc.author === 'me' || canDirect(doc.author); }
function nextFor(doc, fromRank, memberIds) {
  const team = docTeam(doc);
  if (!doc.route || !routeAllowed(doc)) return nextStage(fromRank, memberIds, team);
  const has = new Set(memberIds.filter(id => inTeam(team, id)).map(roleOf));
  const hit = doc.route.find(r => lv(r) > lv(fromRank) && (r === OWNER_RANK || has.has(r)));
  if (hit) return hit;
  // 결재선이 지금 직급에서 끝나면 완료(null). 결재선에 있는 직급보다 아래에서 멈췄으면 기본 결재선으로
  return doc.route.some(r => lv(r) <= lv(fromRank)) ? null : nextStage(fromRank, memberIds, team);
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
// 안내문 예시에 쓸 폴더 (지금 있는 폴더 중에서: 개발/코드가 있으면 그것, 없으면 회의·일반이 아닌 첫 폴더)
function exampleFolder() { const f = folders(); return f.find(x => x === '개발' || x === '코드') || f.find(x => x !== meetingFolder() && x !== '일반') || '일반'; }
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
// 문서 → 원글 링크는 늘 { room, msgId, no } (예전엔 '!' 지정 문서만 글 id 문자열이었음)
function sourceOf(source, room) {
  if (!source) return null;
  if (typeof source === 'object') return source.msgId ? { room: source.room || room || null, msgId: source.msgId, no: source.no || null } : null;
  let no = null;
  try {
    const r = room && require('./store').getRoom(room);
    const i = r ? r.messages.findIndex(m => m.id === source) : -1;
    if (i >= 0) no = i + 1;
  } catch (_) {}
  return { room: room || null, msgId: String(source), no };
}
function setSource(doc, msgId) { doc.source = sourceOf(msgId, doc.room); save(); }
function saveDoc(doc) { save(); mirror(doc); }

function create({ title, body = '', kind = '일반', author, authorName, assignee = null, assigneeName = null, room = null, status = '진행 중', route = null, source = null }) {
  // AI가 직접 쓴 문서는 쓴 AI가 담당
  if (!assignee && author !== 'me') { assignee = author; assigneeName = authorName; }
  const d = load();
  const now = new Date().toISOString();
  const st = STATUSES.includes(status) ? status : '진행 중';
  const doc = {
    id: crypto.randomBytes(5).toString('hex'), no: ++d.seq,
    title: String(title || '').trim().slice(0, 120) || '제목 없음', body: String(body || '').slice(0, 30000),
    kind: folders().includes(kind) ? kind : '일반', status: st,
    author, authorName, assignee, assigneeName, room, stage: null, route: NO_APPROVAL.has(st) ? null : cleanRoute(route), calls: [], source: sourceOf(source, room),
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
    if (status !== '검토 중') clearStage(doc);
    if (NO_APPROVAL.has(status)) doc.route = null;
  }
  if (NO_APPROVAL.has(doc.status)) { clearStage(doc); doc.route = null; }
  if (changes.length) touch(doc, who, whoName, `${changes.join(', ')}을(를) 바꿨어요`);
  return changes.length > 0;
}

// 검토로 올리기 (작성자·담당자)
function submit(doc, who, whoName, memberIds) {
  if (NO_APPROVAL.has(doc.status)) return null;
  // 대표(나)가 쓴 문서는 담당 AI의 직급부터 올라간다
  const ranks = [doc.author !== 'me' && roleOf(doc.author), doc.assignee && roleOf(doc.assignee), who !== 'me' && roleOf(who)].filter(Boolean);
  const base = ranks.length ? ranks.sort((a, b) => lv(b) - lv(a))[0] : OWNER_RANK;
  doc.status = '검토 중';
  // 결재선이 쓴 사람 직급에서 이미 끝나면(과장이 "(결재: 과장)") 대표로 바로 가지 않고 기본 결재선으로
  setStage(doc, nextFor(doc, base, memberIds) || nextStage(base, memberIds, docTeam(doc)), memberIds);
  touch(doc, who, whoName, `${RANKS[doc.stage]} 검토로 올렸어요`);
  return doc.stage;
}

// 지금 이 문서를 검토할 차례인지
function canReview(doc, who) {
  if (who === 'me') return doc.status === '검토 중';
  if (doc.status !== '검토 중' || !doc.stage) return false;
  if (doc.stageWho) return who === doc.stageWho;
  return roleOf(who) === doc.stage && inTeam(docTeam(doc), who);
}
// 지금 검토할 사람 이름들 (화면·알림용)
function reviewersOf(doc, memberIds) {
  if (doc.status !== '검토 중' || !doc.stage || doc.stage === OWNER_RANK) return [];
  if (doc.stageWho) return [doc.stageWho];
  return stageReviewers(doc, doc.stage, memberIds);
}
// 부재 예외: 대표가 승인하면 지금 검토자를 건너뛰고 다음 사람(같은 직급 다음 사람 → 다음 직급)에게 넘긴다
function skipReviewer(doc, who, whoName, memberIds) {
  if (who !== 'me') return { ok: false, error: '결재 건너뛰기는 대표만 할 수 있어요' };
  if (doc.status !== '검토 중' || !doc.stage || doc.stage === OWNER_RANK) return { ok: false, error: '건너뛸 검토 단계가 없어요' };
  const was = doc.stageWho ? doc.stageWho : RANKS[doc.stage];
  if (doc.stageQueue && doc.stageQueue.length) { doc.stageWho = doc.stageQueue.shift(); }
  else setStage(doc, nextFor(doc, doc.stage, memberIds) || OWNER_RANK, memberIds);
  touch(doc, who, whoName, `검토자(${was})가 자리에 없어 다음 결재자에게 넘겼어요`);
  return { ok: true };
}

// 승인: 다음 단계로. 대표가 승인하면 완료.
function approve(doc, who, whoName, note, memberIds) {
  if (!canReview(doc, who)) return { ok: false, error: '지금 이 문서를 검토할 차례가 아니에요' };
  if (who === 'me' || doc.stage === OWNER_RANK) {
    doc.status = '완료'; clearStage(doc);
    touch(doc, who, whoName, '최종 승인했어요 (완료)', note);
    return { ok: true, done: true };
  }
  if (doc.stageQueue && doc.stageQueue.length) { // 같은 직급 다음 사람에게
    doc.stageWho = doc.stageQueue.shift();
    touch(doc, who, whoName, `승인하고 같은 ${RANKS[doc.stage]}에게 넘겼어요`, note);
    if (note) addComment(doc, who, whoName, note, 'approval', true);
    return { ok: true, stage: doc.stage, nextWho: doc.stageWho };
  }
  const next = nextFor(doc, doc.stage, memberIds);
  if (!next) { // 결재선의 마지막 직급이 승인 → 완료
    const by = RANKS[doc.stage];
    doc.status = '완료'; clearStage(doc);
    touch(doc, who, whoName, `${by} 결재로 완료했어요`, note);
    if (note) addComment(doc, who, whoName, note, 'approval', true);
    return { ok: true, done: true, by };
  }
  setStage(doc, next, memberIds);
  touch(doc, who, whoName, `승인하고 ${RANKS[doc.stage]}에게 보고했어요`, note);
  if (note) addComment(doc, who, whoName, note, 'approval', true);
  return { ok: true, stage: doc.stage };
}

// 수정 요청: 작성자(담당자)에게 되돌림
function requestChanges(doc, who, whoName, note) {
  if (!canReview(doc, who)) return { ok: false, error: '지금 이 문서를 검토할 차례가 아니에요' };
  doc.status = '진행 중'; clearStage(doc);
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
  doc.status = '기각'; clearStage(doc);
  touch(doc, who, whoName, '문서를 기각했어요', why);
  addComment(doc, who, whoName, `기각 사유: ${why}`, 'feedback', true);
  return { ok: true };
}
function reopen(doc, who, whoName) {
  if (who !== 'me') return { ok: false, error: '기각된 문서는 대표만 되살릴 수 있어요' };
  if (doc.status !== '기각') return { ok: false, error: '기각된 문서가 아니에요' };
  doc.status = '진행 중'; clearStage(doc);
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
  return list().filter(d => !NO_APPROVAL.has(d.status) && (canReview(d, id) && id !== 'me'
    || ((d.author === id || d.assignee === id) && d.status === '진행 중')));
}

// ── 글 속 문서 명령 ──
const CMD = /^\s*\[문서\s*(작성|초안|공유|참고|안건|수정요청|수정|제출|승인|댓글|삭제요청|삭제|회수|기각)\s*(?:D?(\d+))?\]\s*(.*)$/;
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
    } else if (cur && (['작성', '초안', '공유', '참고', '안건', '수정'].includes(cur.action) || (multiline && cur.action === '댓글'))) {
      cur.body.push(line); // 작성·공유·참고·안건·수정은 다음 줄부터 끝까지가 내용
    } else {
      cur = null;
      rest.push(line);
    }
  }
  for (const c of cmds) c.body = c.body.join('\n').trim();
  return { cmds, rest: rest.join('\n').trim() };
}

module.exports = {
  STATUSES, NO_APPROVAL, KINDS, RANKS, OWNER_RANK, folders, meetingFolder, exampleFolder, folderOp, setSource, saveDoc,
  rev: () => revSeq,
  load, list, get, create, edit, submit, approve, requestChanges, addComment, remove,
  lv, rankList, rankLabel, labelOf, groupNames, rankNames, canDirect, setDirect, mayCall, managersFor, rankOp, moveOrder, orderIndexOf: id => orderIndex(id), reviewersOf, skipReviewer, setStage, clearStage,
  roleOf, setRole, teamOf, setTeam, renameTeam, docTeam, inTeam, nextStage, nextFor, canReview, todoFor, parseCommands, parseRoute, isNoApprovalRoute, cleanRoute,
  addCall, clearCalls, callsFor, requestDelete, rejectDelete, reject, reopen, withdraw, restore, withdrawnList, getWithdrawn,
  roles: () => ({ ...load().roles }),
  teams: () => [...new Set(Object.values(load().teams))].sort(),
};
