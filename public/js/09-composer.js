// ── 입력창 (@ 자동완성 + 보내기) — 대화창·댓글창에 하나씩 ─────────
function mentionCandidates() {
  if (!room) return [];
  return [
    ...room.agents.map(a => ({ id: a.id, name: a.name, aliases: a.aliases || [], sub: (a.aliases && a.aliases.length ? `원래 ${a.aliases[0]} · ` : '') + nativeState(a)[1] })),
    ...activeGuests().map(g => ({ id: g.id, name: g.name, sub: '초대한 AI · ' + guestState(g)[1] })),
    { id: null, name: '모두', sub: '내 맥의 AI 모두 부르기' },
    ...callGroups().map(g => ({ id: null, name: g.name, sub: `${g.members.length}명 · ${g.members.map(id => nameOf(id)).join(', ')}` })),
  ];
}
// 묶어서 부르기: 직급(조직 화면에서 정한 것)과 팀 호칭·팀. 직급 창(문서함)에서 정한 것.
function callGroups() {
  if (!room || !room.ranks) return [];
  const ids = [...room.agents.map(a => a.id), ...activeGuests().map(g => g.id)];
  const groups = new Map();
  for (const id of ids) {
    const r = room.ranks[id];
    if (!r) continue;
    // 직급 기본 이름 · 팀 호칭(예: 매니저) · 팀. 직급은 높은 것부터
    for (const key of [...new Set([r.base, r.rank, r.team].filter(Boolean))]) {
      if (!groups.has(key)) groups.set(key, { members: [], lv: key === r.team ? 0 : r.lv || 0 });
      groups.get(key).members.push(id);
    }
  }
  return [...groups].map(([name, g]) => ({ name, members: g.members, lv: g.lv }))
    .sort((a, b) => b.lv - a.lv || a.name.localeCompare(b.name, 'ko'));
}
// 글 속 @들을 풀어서: 받을 사람, 묶음을 썼는지, 모르는 이름
function resolveCalls(text) {
  const toks = mentionToks(text);
  // 호칭을 바꾼 맥 AI는 원래 이름(@GPT)으로도 부를 수 있다
  const people = [...room.agents.flatMap(a => [a.name, ...(a.aliases || [])].map(name => ({ id: a.id, name }))), ...activeGuests().map(g => ({ id: g.id, name: g.name }))];
  const departed = room.guests.filter(g => g.revoked).map(g => g.name);
  const groups = callGroups();
  const to = new Set(); const unknown = []; let grouped = false;
  for (const t of toks) {
    if (['나', '모두', 'all', 'everyone'].some(n => nameHit(t, n))) continue;
    const g = groups.find(x => nameHit(t, x.name));
    const p = people.filter(x => nameHit(t, x.name)).sort((a, b) => b.name.length - a.name.length)[0];
    if (g && (!p || g.name.length >= p.name.length)) { grouped = true; g.members.forEach(id => to.add(id)); continue; }
    if (p) { to.add(p.id); continue; }
    if (departed.some(n => nameHit(t, n))) continue; // 나간 멤버는 따로 안내
    unknown.push('@' + t);
  }
  return { to: [...to], grouped, unknown };
}
// 입력칸 위 안내: 묶음으로 부르면 받을 사람을 미리, 모르는 이름이면 빨갛게
// 인식된 지정은 칩으로: "→ 댓글로 답받기", "/마감 · 보내기 전 확인"
const SLASH_CHIP = { 문서: '새 문서 만들기', 요약: 'AI 요약 보기', 할일: '할 일에 저장', 인박스: '나를 부른 글로', 마감: '마감 지시 · 보내기 전 확인', 승인: '[승인 요청]으로 올리기', 투표: '투표 만들기' };
function drawCallHint(input, hint) {
  if (!room) return;
  const v = input.value;
  const r = resolveCalls(v);
  const bang = bangOf(v);
  const sl = slashScan(v);
  const chips = [];
  if (sl && sl.known) chips.push(`<span class="hint-chip k-cmd">/${esc(sl.name)} · ${esc(SLASH_CHIP[sl.name] || '')}</span>`);
  if (bang && bang.label) chips.push(`<span class="hint-chip k-bang">→ ${esc(bang.chip)}</span>`);
  const bad = r.unknown.length ? `${r.unknown.join(', ')}: 없는 이름이에요. 보내기 전에 고쳐 주세요.`
    : bang && bang.unknown ? (bang.why ? `${bang.why} 이대로 보내면 보통 글로 올라가요.` : `${bang.unknown}: 모르는 명령이에요. 이대로 보내면 보통 글로 올라가요.`)
    : sl && sl.name && !sl.known ? `/${sl.name}: 없는 명령이에요.` : '';
  const who = r.grouped ? `받는 사람 ${r.to.length}명: ${r.to.map(id => nameOf(id)).join(', ')}` : '';
  hint.hidden = !bad && !chips.length && !who;
  hint.classList.toggle('bad', !!bad);
  hint.innerHTML = bad ? esc(bad) : `${chips.join('')}${who ? `<span>${esc(who)}</span>` : ''}`;
}

// ── `/` 명령 · `#` 연결 ──
// 명령은 글 맨 앞에서만. 목록에서 고르면 형식이 채워지고, 보내면 여기서 처리한다.
const COMMANDS = [
  { name: '문서', fill: '/문서 ', sub: '문서함에 새 문서 · /문서 제목 (다음 줄부터 내용)' },
  { name: '요약', fill: '/요약 ', sub: 'AI가 최근 글 요약 · /요약 30 (숫자 없으면 안 읽은 글)' },
  { name: '할일', fill: '/할일 ', sub: '방 노트 할 일에 저장 · /할일 내용 @담당' },
  { name: '인박스', fill: '/인박스', sub: '나를 부른 글로 이동' },
  { name: '마감', fill: '/마감 20 @', sub: '마감 있는 지시 · /마감 20 @대상 내용 (보내기 전 확인)' },
  { name: '승인', fill: '/승인 ', sub: '[승인 요청] 줄로 올리기 · /승인 내용' },
  { name: '투표', fill: '/투표 ', sub: '버튼 투표 · /투표 짜장 짬뽕 또는 /투표 점심? | 짜장 | 짬뽕' },
];
// "!" 답할 곳 (서버 lib/routes.js와 같은 규칙): 맨 앞(앞 공백 허용) 또는 말 중간의 공백·줄바꿈 뒤, 뒤에 공백·줄 끝.
// 말 중간에서는 정해진 명령 낱말만. 코드·인용 안은 무시. 처음 하나만.
const BANG_BASE = [
  { name: '!대화창', sub: 'AI가 대화창에 새 글로 답해요' },
  { name: '!댓글', sub: 'AI가 이 글의 댓글로 답해요' },
  { name: '!문서', sub: 'AI가 문서로 써요 · !문서:폴더 로 폴더 지정' },
  { name: '!공유', sub: '결재 없는 공유 문서로 써요 · !공유:폴더' },
  { name: '!참고', sub: '결재 없는 참고 문서로 써요 · !참고:폴더' },
  { name: '!안건', sub: '결재 없는 안건 문서로 써요 · !안건:폴더' },
  { name: '!회의', sub: '회의 문서를 하나 열고, 모두의 답을 그 문서 댓글로 모아요' },
  { name: '!문서댓글 D', sub: '정한 문서의 문서 댓글로 답해요 · 예: !문서댓글 D21' },
];
function folderList() { return hashDocs.kinds || ['회의', '기획', '디자인', '개발', '보고', '개발요청', '일반']; }
const meetingName = () => hashDocs.meeting || '회의';
function maskCode(s) {
  return s.replace(/```[\s\S]*?(?:```|$)/g, x => x.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, x => ' '.repeat(x.length))
    .replace(/^[ \t]*>.*$/gm, x => ' '.repeat(x.length));
}
function bangClassify(tok, after) {
  if (tok === '대화창') return { label: '→ 대화창', chip: '대화창 새 글로 답받기', used: 0 };
  if (tok === '댓글') return { label: '→ 댓글', chip: '댓글로 답받기', used: 0 };
  if (tok === '문서댓글') {
    const d = after.match(/^[ \t]+D?(\d{1,5})(?=\s|$)/i);
    if (!d) return { unknown: '!문서댓글 (문서 번호를 적어 주세요)' };
    if (hashDocs.nos && hashDocs.nos.size && !hashDocs.nos.has(Number(d[1]))) return { unknown: `!문서댓글 D${d[1]}`, why: `D${d[1]}: 없는 문서예요.`, used: d[0].length };
    return { label: `→ 문서댓글 D${d[1]}`, chip: `D${d[1]} 문서 댓글로 답받기`, used: d[0].length };
  }
  const na = tok.match(/^(공유|참고|안건)(?:[:：](.+))?$/);
  if (na) {
    const f = na[2] ? na[2].trim() : '일반';
    if (na[2] && !folderList().includes(f)) return { unknown: `!${tok}` };
    return { label: `→ ${na[1]}${f !== '일반' ? ` (${f})` : ''}`, chip: `결재 없는 ${na[1]} 문서로 답받기${f !== '일반' ? ` · ${f} 폴더` : ''}`, used: 0 };
  }
  const f = tok === '문서' ? '일반' : /^문서[:：]/.test(tok) ? tok.slice(3) : tok;
  if (f === '회의' || f === meetingName()) return { label: '→ 회의 문서', chip: '회의 문서를 열고 문서 댓글로 모으기', used: 0 };
  if (folderList().includes(f)) return { label: `→ 문서${f !== '일반' ? ` (${f})` : ''}`, chip: `문서로 답받기${f !== '일반' ? ` · ${f} 폴더` : ''}`, used: 0 };
  return { unknown: `!${tok}` };
}
// → { at, len, lead, label, chip } | { at, len, lead, unknown } | null  (at·len: 지울/칠할 글자 범위)
function bangScan(text) {
  const s = String(text || '');
  const masked = maskCode(s);
  const re = /(^|\s)!([^\s!][^\s]*)(?=\s|$)/g;
  let m;
  while ((m = re.exec(masked))) {
    const at = m.index + m[1].length;
    const tok = s.slice(at + 1, at + 1 + m[2].length);
    const lead = !s.slice(0, at).trim();
    const r = bangClassify(tok, s.slice(at + 1 + tok.length));
    if (r.label) return { at, len: 1 + tok.length + r.used, lead, label: r.label, chip: r.chip };
    if (lead || r.used) return { at, len: 1 + tok.length + (r.used || 0), lead, unknown: r.unknown, why: r.why };
  }
  return null;
}
function bangOf(text) { return bangScan(text); }
// "/" 명령: 글 맨 앞, 또는 맨 앞 @이름들 바로 뒤 ("@지피티 /요약 30"). 파일 경로·1/2 때문에 중간은 안 받음
function slashScan(text) {
  const m = String(text || '').match(/^(\s*(?:@[^\s@]+\s+)*)\/([가-힣A-Za-z]*)/);
  if (!m || (m[2] && !/[가-힣]/.test(m[2]))) return null;
  const cmd = COMMANDS.find(c => c.name === m[2]);
  return { lead: m[1], at: m[1].length, len: 1 + m[2].length, name: m[2], known: !!cmd };
}
function bangCandidates(q) {
  const folders = folderList().filter(f => f !== '일반' && f !== meetingName()).map(f => ({ name: `!${f}`, sub: `문서로 · ${f} 폴더` }));
  const base = [...BANG_BASE, { name: '!일반', sub: '문서로 · 일반 폴더' }, ...folders];
  const docsN = (/^문서댓글/.test(q || '') ? hashDocs.list : hashDocs.list.slice(0, 8)).map(d => ({ name: `!문서댓글 D${d.no}`, sub: `${d.title} 문서 댓글로` }));
  return [...base, ...docsN].filter(c => !q || c.name.slice(1).startsWith(q) || (q.startsWith('문서댓글') && c.name.slice(1).replace(' D', ' ').startsWith(q.replace(/ D?/, ' ')))).slice(0, 20)
    .map(c => ({ ...c, kind: 'bang', mark: '!', fill: c.name.endsWith(' D') ? c.name : c.name + ' ' }));
}
let hashDocs = { at: 0, list: [], nos: null };
async function loadHashDocs() {
  if (Date.now() - hashDocs.at < 60000) return false;
  hashDocs.at = Date.now();
  try {
    const d = await (await fetch('/api/docs')).json();
    const all = (d.docs || []).slice().sort((a, b) => b.no - a.no);
    hashDocs.list = all;
    hashDocs.nos = new Set(all.map(x => x.no));
    hashDocs.kinds = d.kinds;
    hashDocs.meeting = d.meeting;
  } catch (_) {}
  return true;
}
// `#` 목록: 최근 글 번호 + 문서 번호 (검색 먼저, 자르기 나중)
function hashCandidates(q) {
  const msgs = (room ? room.messages : []).map((m, i) => ({ m, no: i + 1 }))
    .filter(x => !x.m.parent && !x.m.deleted && x.m.kind === 'text' && x.m.text).reverse()
    .map(x => ({ kind: 'hash', name: '#' + x.no, ins: '#' + x.no, mark: '#', sub: `${nameOf(x.m.author)}: ${x.m.text.replace(/\s+/g, ' ').slice(0, 40)}` }));
  const ds = hashDocs.list.map(d => ({ kind: 'hash', name: 'D' + d.no, ins: 'D' + d.no, mark: 'D', sub: `${d.title} · ${d.status}` }));
  if (!q) return [...ds.slice(0, 6), ...msgs.slice(0, 24)];
  const ql = q.toLowerCase();
  return [...ds, ...msgs].filter(c => c.name.toLowerCase().replace('#', '').startsWith(ql) || c.name.toLowerCase().startsWith(ql) || c.sub.toLowerCase().includes(ql)).slice(0, 30);
}
// 투표 글 읽기: "[투표] 질문" 다음 "- 항목" 줄들
function pollOf(m) {
  if (!m || m.deleted || !/^\[투표\]/.test(m.text || '')) return null;
  const lines = m.text.split('\n');
  const question = lines[0].replace(/^\[투표\]\s*/, '').trim();
  const options = lines.slice(1).map(l => l.match(/^\s*[-*]\s+(.+)$/)).filter(Boolean).map(x => x[1].trim()).slice(0, 8);
  return options.length >= 2 ? { question, options } : null;
}
// 표: 방 주인은 버튼(m.votes), AI는 "[투표 #번호] 항목" 글. 사람마다 마지막 표만 센다.
function pollVotes(m, poll) {
  const no = noOf(m.id); const by = {};
  for (const [opt, who] of Object.entries(m.votes || {})) for (const id of who) by[id] = opt;
  const re = new RegExp(`\\[투표\\s*#${no}\\]\\s*([^\\n]+)`);
  for (const x of room.messages) {
    if (x.deleted || x.author === 'me' || !x.text || Date.parse(x.at) < Date.parse(m.at)) continue;
    const hit = x.text.match(re);
    if (!hit) continue;
    const said = hit[1].trim().replace(/[.!。]$/, '');
    const n = Number(said);
    const opt = poll.options[n - 1] && /^\d+$/.test(said) ? poll.options[n - 1]
      : poll.options.find(o => o === said) || poll.options.find(o => said.startsWith(o) || o.startsWith(said));
    if (opt) by[x.author] = opt;
  }
  return poll.options.map(o => ({ opt: o, who: Object.keys(by).filter(id => by[id] === o) }));
}
function parsePoll(rest) {
  let parts = rest.includes('|') ? rest.split('|') : rest.split(/\s+/);
  parts = parts.map(x => x.trim()).filter(Boolean);
  let question = '';
  if (rest.includes('|') && parts.length >= 3) question = parts.shift();
  else if (!rest.includes('|') && parts.length >= 3 && /[?？]$/.test(parts[0])) question = parts.shift();
  return { question: question || '어느 쪽이 좋을까요?', options: parts.slice(0, 8) };
}
// 보낸 글이 명령이면 처리. { done } = 여기서 끝, { send } = 바꾼 글을 방에 올림, null = 명령 아님
async function runCommand(text, { parent } = {}) {
  // 맨 앞 @이름들 뒤의 명령도 받는다: "@지피티 /요약 30" · "@GPT /마감 10 정리" → 부른 이름은 내용 앞에 붙인다
  const lm = text.match(/^((?:@[^\s@]+\s+)*)\/([가-힣A-Za-z]+)(?:[ \t]+([\s\S]*))?$/);
  if (!lm || !/[가-힣]/.test(lm[2])) return null; // "/Users/..." 같은 글은 그대로 보냄
  const at = lm[1].trim();
  const m = [null, lm[2], lm[3]];
  const name = m[1];
  const rest0 = (m[2] || '').trim();
  const withAt = t => (at ? `${at} ${t}` : t);
  const rest = name === '마감' ? rest0.replace(/^(\d{1,4}\s*분?)\s+/, (x, n) => `${n} ${at ? at + ' ' : ''}`) : name === '할일' ? withAt(rest0) : rest0;
  const cmd = COMMANDS.find(c => c.name === name);
  if (!cmd) { toast(`/${name}: 없는 명령이에요. /를 치면 쓸 수 있는 명령이 나와요`, true); return { keep: true }; }
  if (name === '인박스') { setView('mentions'); return { done: true }; }
  if (name === '문서') {
    const [title, ...body] = rest.split('\n');
    if (!title.trim()) { toast('/문서 다음에 제목을 적어 주세요', true); return { keep: true }; }
    const res = await postJson('/api/docs', { title: title.trim(), body: body.join('\n').trim(), room: ROOM });
    if (!res || res.error || !res.doc) { toast((res && res.error) || '문서를 만들지 못했어요', true); return { keep: true }; }
    hashDocs.at = 0;
    toast(`문서 D${res.doc.no} "${res.doc.title}"을(를) 만들었어요`);
    openDoc(res.doc.no, { editing: true });
    return { done: true };
  }
  if (name === '요약') {
    const n = parseInt(rest, 10);
    const from = n > 0 ? Math.max(0, room.messages.length - n)
      : (unreadBar && unreadBar.room === ROOM ? unreadBar.from : Math.max(0, room.messages.length - 30));
    toast('요약하는 중이에요…');
    const res = await postJson('/api/summary', { kind: 'unread', room: ROOM, from });
    if (!res || res.error) { toast((res && res.error) || '요약하지 못했어요', true); return { done: true }; }
    openModal(`<h4>최근 글 ${room.messages.length - from}개 요약</h4><p class="muted">${esc(res.by || '')}</p><div class="sum-text">${esc(res.text)}</div><div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">닫기</button></div>`);
    return { done: true };
  }
  if (name === '할일') {
    const r = resolveCalls(rest);
    if (r.unknown.length) { toast(`${r.unknown.join(', ')}: 없는 이름이에요`, true); return { keep: true }; }
    const what = rest.replace(/@\S+/g, '').replace(/\s+/g, ' ').trim();
    if (!what) { toast('/할일 다음에 내용을 적어 주세요', true); return { keep: true }; }
    const res = await postJson(`/api/rooms/${ROOM}/todos`, { text: what, assignee: r.to[0] || null });
    if (res && res.error) { toast(res.error, true); return { keep: true }; }
    if (res && res.messages) render(res);
    toast(`할 일에 넣었어요${r.to[0] ? ` · 담당 ${nameOf(r.to[0])}` : ''}`);
    return { done: true };
  }
  if (name === '승인') {
    if (!rest) { toast('/승인 다음에 내용을 적어 주세요', true); return { keep: true }; }
    return { send: withAt(`[승인 요청] ${rest}`) };
  }
  if (name === '투표') {
    const p = parsePoll(rest);
    if (p.options.length < 2) { toast('항목을 두 개 이상 적어 주세요 · 예: /투표 짜장 짬뽕', true); return { keep: true }; }
    return { send: withAt(`[투표] ${p.question}\n${p.options.map(o => '- ' + o).join('\n')}`) };
  }
  if (name === '마감') {
    const mm = rest.match(/^(\d{1,4})\s*분?\s+([\s\S]+)$/);
    if (!mm || !Number(mm[1])) { toast('예: /마감 20 @GPT 회의록 정리', true); return { keep: true }; }
    const mins = Number(mm[1]); const body = mm[2].trim();
    const r = resolveCalls(body);
    const all = mentionToks(body).some(t => nameHit(t, '모두'));
    if (r.unknown.length) { toast(`${r.unknown.join(', ')}: 없는 이름이에요`, true); return { keep: true }; }
    if (!r.to.length && !all) { toast('누구에게 맡길지 @이름으로 적어 주세요', true); return { keep: true }; }
    const due = new Date(Date.now() + mins * 60000);
    const hhmm = due.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const ok = await confirmBox(`<h4>마감 지시 보내기</h4>
      <div class="dl-preview"><b>${hhmm} 마감</b> <span class="muted">(${mins}분 뒤)</span></div>
      <p>대상: <b>${esc(all ? '모두' : r.to.map(id => nameOf(id)).join(', '))}</b></p>
      <p class="muted">${esc(body.replace(/@\S+\s*/g, '').trim() || '(내용 없음)')}</p>`, '보내기');
    if (!ok) return { keep: true };
    return { send: `[마감 ${mins}분] ${body}` };
  }
  return null;
}
// 확인 창: 보내기/취소 → true/false
function confirmBox(html, yes) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (done) return; done = true; obs.disconnect(); resolve(v); };
    openModal(`${html}<div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="primary" data-confirm="yes">${esc(yes)}</button></div>`);
    const box = $('modal-box');
    box.querySelector('[data-confirm="yes"]').addEventListener('click', () => { closeModal(); finish(true); });
    const obs = new MutationObserver(() => { if ($('modal').hidden) finish(false); });
    obs.observe($('modal'), { attributes: true, attributeFilter: ['hidden'] });
  });
}

// ── 입력창 강조: textarea 뒤에 같은 글꼴·여백의 층을 깔고, 인식된 !명령·/명령·@이름·#번호를 칠한다 ──
// 글자 폭이 달라지면 커서가 어긋나서 굵기 대신 색·바탕·밑줄만 쓴다. 문제가 생기면 강조를 끄고 원래 입력창으로.
function hlRanges(text, isName) {
  const out = [];
  const add = (a, b, cls) => { if (b > a && !out.some(r => a < r[1] && b > r[0])) out.push([a, b, cls]); };
  const bang = bangScan(text);
  if (bang) add(bang.at, bang.at + bang.len, bang.unknown ? 'hl-bad' : 'hl-cmd');
  const sl = slashScan(text);
  if (sl && sl.name) add(sl.at, sl.at + sl.len, sl.known ? 'hl-cmd' : 'hl-bad');
  const masked = maskCode(text);
  let m;
  const at = /(^|\s)@([^\s@]+)/g;
  while ((m = at.exec(masked))) { const a = m.index + m[1].length; const ok = isName ? isName(m[2]) : true; if (ok !== null) add(a, a + 1 + m[2].length, ok ? 'hl-at' : 'hl-bad'); }
  const ref = /(^|[\s(])(#\d+|D\d+)(?![\dA-Za-z_])/g;
  while ((m = ref.exec(masked))) { const a = m.index + m[1].length; add(a, a + m[2].length, 'hl-ref'); }
  return out.sort((x, y) => x[0] - y[0]);
}
function attachHL(ta, isName) {
  if (!ta || ta.dataset.hl) return null;
  ta.dataset.hl = '1';
  const layer = document.createElement('div');
  layer.className = 'hl-layer';
  layer.setAttribute('aria-hidden', 'true');
  ta.parentNode.insertBefore(layer, ta);
  let last = null;
  const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'tabSize', 'textIndent', 'wordSpacing'];
  const sync = () => {
    try {
      const v = ta.value;
      const cs = getComputedStyle(ta);
      for (const k of COPY) layer.style[k] = cs[k];
      Object.assign(layer.style, { left: ta.offsetLeft + ta.clientLeft + 'px', top: ta.offsetTop + ta.clientTop + 'px', width: ta.clientWidth + 'px', height: ta.clientHeight + 'px' });
      if (v !== last) {
        last = v;
        let html = '', i = 0;
        for (const [a, b, cls] of hlRanges(v, isName)) { html += esc(v.slice(i, a)) + `<span class="${cls}">${esc(v.slice(a, b))}</span>`; i = b; }
        layer.innerHTML = html + esc(v.slice(i)) + '\n';
      }
      layer.scrollTop = ta.scrollTop;
      ta.classList.add('hl-on');
    } catch (_) { ta.classList.remove('hl-on'); layer.textContent = ''; }
  };
  ['input', 'scroll', 'focus', 'keyup', 'select'].forEach(ev => ta.addEventListener(ev, sync));
  new ResizeObserver(sync).observe(ta);
  // 코드가 value를 바꿀 때(보낸 뒤 비우기 등)도 따라가게
  const timer = setInterval(() => { if (!ta.isConnected) return clearInterval(timer); if (ta.value !== last) sync(); }, 400);
  sync();
  return sync;
}
// 대화창·댓글창: 지금 방의 멤버 이름으로 @를 확인 (모두·묶음 포함). 방이 없으면 칠하지 않음
const roomNameCheck = t => {
  if (!room) return null;
  if (['나', '모두', 'all', 'everyone'].some(n => nameHit(t, n))) return true;
  return !resolveCalls('@' + t).unknown.length;
};

function makeComposer({ input, popEl, form, sendBtn, getParent, attacher }) {
  const hlSync = attachHL(input, roomNameCheck);
  const pop = { open: false, items: [], index: 0, start: 0, end: 0 };
  // 높이는 글에 맞추고, 최대 높이를 넘을 때만 스크롤바를 보여 준다
  const size = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
    input.style.overflowY = input.scrollHeight > 160 ? 'auto' : 'hidden';
    if (hlSync) hlSync();
  };
  const close = () => { pop.open = false; pop.index = 0; popEl.hidden = true; };
  const draw = () => {
    popEl.hidden = false;
    popEl.innerHTML = pop.items.map((c, i) => `
      <div class="opt ${i === pop.index ? 'sel' : ''}" data-i="${i}">
        ${c.id ? charEl(c.id) : `<span class="all-mark k-${c.kind || 'at'}">${esc(c.mark || '@')}</span>`}
        <div><div>${esc(c.name)}</div><small>${esc(c.sub)}</small></div>
      </div>`).join('');
    const selEl = popEl.querySelector('.opt.sel');
    if (selEl) selEl.scrollIntoView({ block: 'nearest' }); // 키보드로 내려가도 고른 줄이 보이게
  };
  const update = () => {
    const caret = input.selectionStart;
    const before = input.value.slice(0, caret);
    let items, start;
    const cm = before.match(/^(\s*(?:@[^\s@]+\s+)*)\/([^\s/]*)$/); // 명령: 글 맨 앞, 또는 맨 앞 @이름들 뒤
    const bm = before.match(/(^|\s)!([^\s!]*(?: D?\d*)?)$/); // ! 답할 곳: 맨 앞 또는 공백 뒤 (댓글에서도)
    const hm = before.match(/(^|\s)#([^\s#]*)$/);
    const m = before.match(/(^|\s)@([^\s@]*)$/);
    if (bm) {
      loadHashDocs().then(got => { if (got && pop.open && pop.kind === 'bang') update(); });
      items = bangCandidates(bm[2]);
      start = caret - bm[2].length - 1;
    } else if (cm) {
      const q = cm[2];
      items = COMMANDS.filter(c => !q || c.name.startsWith(q)).map(c => ({ ...c, kind: 'cmd', mark: '/', name: '/' + c.name }));
      start = cm[1].length;
    } else if (hm) {
      loadHashDocs().then(got => { if (got && pop.open && pop.kind === 'hash') update(); });
      items = hashCandidates(hm[2]);
      start = caret - hm[2].length - 1;
    } else if (m) {
      const q = m[2].toLowerCase();
      items = mentionCandidates().filter(c => !q || c.name.toLowerCase().includes(q) || (c.aliases || []).some(a => a.toLowerCase().includes(q)));
      start = caret - m[2].length - 1;
    } else return close();
    if (!items.length) return close();
    Object.assign(pop, { open: true, items, start, end: caret, kind: bm ? 'bang' : cm ? 'cmd' : hm ? 'hash' : 'at' });
    pop.index = Math.min(pop.index, items.length - 1);
    draw();
  };
  const pick = i => {
    const c = pop.items[i];
    if (!c) return;
    const tag = c.kind === 'cmd' || c.kind === 'bang' ? c.fill : c.kind === 'hash' ? c.ins + ' ' : '@' + c.name + ' ';
    input.value = input.value.slice(0, pop.start) + tag + input.value.slice(pop.end);
    const pos = pop.start + tag.length;
    input.focus();
    input.selectionStart = input.selectionEnd = pos;
    close();
    size();
    input.dispatchEvent(new Event('input')); // 받는 사람 띠를 바로 갱신
  };

  popEl.addEventListener('mousedown', e => {
    const opt = e.target.closest('.opt');
    if (!opt) return;
    e.preventDefault(); // 입력창의 포커스를 지키기
    pick(Number(opt.dataset.i));
  });
  const ready = () => form.classList.toggle('ready', !!input.value.trim() || !!form.previousElementSibling?.querySelector?.('.thumb'));
  const hint = document.createElement('div');
  hint.className = 'call-hint'; hint.hidden = true;
  form.parentNode.insertBefore(hint, form);
  input.addEventListener('input', () => { size(); update(); ready(); drawCallHint(input, hint); });
  form.addEventListener('ready-check', ready);
  input.addEventListener('click', update);
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', e => {
    if (pop.open && !e.isComposing) {
      if (e.key === 'ArrowDown') { e.preventDefault(); pop.index = (pop.index + 1) % pop.items.length; return draw(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); pop.index = (pop.index - 1 + pop.items.length) % pop.items.length; return draw(); }
      // 다 친 명령은 Enter로 바로 보낸다: "/인박스", "!문서댓글 D21"
      const typed = input.value.slice(pop.start, pop.end).trim();
      const done = e.key === 'Enter' && ((pop.kind === 'cmd' && input.value.trim().endsWith(pop.items[pop.index].fill.trim()) && typed === pop.items[pop.index].fill.trim())
        || (pop.kind === 'bang' && pop.items.some(c => c.name === typed) && /\d$/.test(typed)));
      if (done) close(); // "/인박스"처럼 다 친 명령은 Enter로 바로 실행
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(pop.index); }
      if (e.key === 'Escape') { e.preventDefault(); return close(); }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isMobile()) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  let sending = false; // Enter 연타로 같은 글이 두 번 가지 않게
  // 보내기에 실패하면 쓴 글을 입력창에 되돌려 놓는다 (연결이 끊긴 사이 글이 조용히 사라지지 않게)
  function restore(text, attachments, why) {
    if (!input.value.trim()) { input.value = text; size(); form.classList.toggle('ready', !!text); }
    toast(`보내지 못했어요${why ? ` (${why})` : ''}. 글을 입력창에 되돌려 놨어요. 다시 보내 주세요${attachments.length ? ' · 사진은 다시 올려 주세요' : ''}`, true);
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;
    let text = input.value.trim();
    if (attacher && attacher.busy()) return toast('사진을 올리는 중이에요. 잠시만요');
    if (slashScan(text)) {
      sending = true;
      let r;
      try { r = await runCommand(text, { parent: getParent() }); } finally { sending = false; }
      if (r && r.keep) return;
      if (r && r.done) { input.value = ''; size(); form.classList.remove('ready'); close(); hint.hidden = true; return; }
      if (r && r.send) text = r.send;
    }
    const bad = resolveCalls(text).unknown;
    if (bad.length) return toast(`${bad.join(', ')}: 없는 이름이에요. 전체에게 보내지 않았어요`, true);
    hint.hidden = true;
    const activeNames = new Set(activeGuests().map(g => g.name));
    const goneCalled = [...new Set(room.guests.filter(g => g.revoked && !activeNames.has(g.name) && text.includes('@' + g.name)).map(g => g.name))];
    if (goneCalled.length) toast(`${goneCalled.join(', ')}은(는) 방에서 나가서 호출이 가지 않아요`, true);
    const attachments = attacher ? attacher.take() : [];
    if (!text && !attachments.length) return;
    close();
    sending = true;
    sendBtn.disabled = true;
    input.value = '';
    size();
    form.classList.remove('ready');
    try {
      const parent = getParent();
      const body = { text, attachments };
      if (parent) body.parent = parent;
      let res;
      try {
        res = await postJson(`/api/rooms/${ROOM}/messages`, body);
      } catch (_) {
        return restore(text, attachments, '서버에 연결할 수 없어요');
      }
      if (res && res.error) return restore(text, attachments, res.error);
      if (!res || !Array.isArray(res.messages)) return restore(text, attachments, '서버 응답이 이상해요');
      render(res);
      if (!parent) $('log').scrollTop = $('log').scrollHeight;
    } finally {
      sending = false;
      sendBtn.disabled = false;
      if (!isMobile()) input.focus(); else input.blur();
    }
  });
  return { redraw: () => pop.open && draw() };
}

const mainComposer = makeComposer({
  input: $('input'), popEl: $('mention-pop'), form: $('form'), sendBtn: $('send'), getParent: () => null,
  attacher: makeAttacher({ btn: document.createElement('button'), input: $('attach-input'), strip: $('attach-strip'), textarea: $('input') }),
});
const threadComposer = makeComposer({
  input: $('thread-input'), popEl: $('thread-mention-pop'), form: $('thread-form'), sendBtn: $('thread-send'), getParent: () => threadId,
  attacher: makeAttacher({ btn: document.createElement('button'), input: $('thread-attach-input'), strip: $('thread-attach-strip'), textarea: $('thread-input') }),
});

async function refresh() {
  try {
    if (docsOn) {
      const q = docsRev ? `?since=${encodeURIComponent(docsRev)}` : '';
      const res = await fetch('/api/docs' + q);
      if (res.status === 401) { location.href = '/login'; return; }
      const d = await res.json();
      if (!d.same) {
        docsData = d;
        docsRev = String(d.rev || '');
        const all = (d.docs || []).slice().sort((a, b) => b.no - a.no);
        hashDocs = { at: Date.now(), list: all, nos: new Set(all.map(x => x.no)), kinds: d.kinds, meeting: d.meeting };
        renderDocs();
      }
      // 왼쪽 방 목록은 가끔만 새로 받는다
      if (!roomsList.length || Date.now() - docsRoomsAt > 10000) {
        docsRoomsAt = Date.now();
        const hq = homeRev && roomsList.length ? `?since=${encodeURIComponent(homeRev)}` : '';
        const h = await fetch('/api/home' + hq).then(r => r.json()).catch(() => null);
        if (h && !h.same) {
          if (h.rev) homeRev = String(h.rev);
          if (h.rooms) renderRooms(h.rooms);
        }
      } else renderRooms(roomsList);
      return;
    }
    if (homeOn) {
      const hq = home && homeRev ? `?since=${encodeURIComponent(homeRev)}` : '';
      const res = await fetch('/api/home' + hq);
      if (res.status === 401) { location.href = '/login'; return; }
      const d = await res.json();
      if (d.same) {
        if (d.rev) homeRev = String(d.rev);
        if ((!homeInboxKey || (opsOpen && !homeOpsKey)) && home) renderHome();
        online(true);
        return;
      }
      home = d.partial && home ? { ...home, ...d } : d;
      if (d.rev) homeRev = String(d.rev);
      renderHome();
      checkMention(home.lastMention);
      online(true);
      return;
    }
    const useDelta = room && room.id === ROOM && roomRev;
    const url = useDelta ? `/api/rooms/${ROOM}?after=${room.messages.length}&since=${encodeURIComponent(roomRev)}` : `/api/rooms/${ROOM}`;
    const res = await fetch(url);
    if (res.status === 401) { location.href = '/login'; return; }
    if (res.status === 404) { // 지워졌거나 없는 방 → 첫 방으로
      const list = await (await fetch('/api/rooms')).json();
      if (list.length && list[0].id !== ROOM) { ROOM = ''; switchRoom(list[0].id); }
      return;
    }
    const data = await res.json();
    if (data.same) {
      if (data.rev) roomRev = String(data.rev);
      online(true);
      return;
    }
    if (data.delta && room && room.id === ROOM) {
      const msgs = room.messages.slice();
      for (const u of (data.updated || [])) if (u.index >= 0 && u.index < msgs.length) msgs[u.index] = u.msg;
      if (data.added && data.added.length) msgs.push(...data.added);
      const merged = { ...room, ...data, messages: msgs };
      delete merged.delta; delete merged.added; delete merged.updated; delete merged.total;
      render(merged);
    } else {
      render(data);
    }
    mainComposer.redraw();
    threadComposer.redraw();
    online(true);
  } catch (_) {
    online(false);
  }
}
// 서버에 닿지 못하면 위쪽에 띠를 띄우고, 다시 연결되면 지운다
let lastOkAt = Date.now(), failCount = 0;
function online(ok) {
  if (ok) { lastOkAt = Date.now(); failCount = 0; $('offline-bar').hidden = true; return; }
  if (++failCount < 2) return; // 한 번 실패는 넘어간다
  $('offline-bar').hidden = false;
  $('offline-bar').textContent = `서버에 연결할 수 없어요 · 마지막 연결 ${time(new Date(lastOkAt).toISOString())} · 맥의 SeenIt 창이 켜져 있는지 확인해 주세요`;
}

async function checkAgents() {
  try {
    const list = await (await fetch('/api/agents')).json();
    agentHealth = Object.fromEntries(list.map(a => [a.id, a.ok]));
  } catch (_) {}
}

function syncFriendsToggle() {
  $('friends-toggle').classList.toggle('on', !document.body.classList.contains('friends-hidden'));
}
const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
