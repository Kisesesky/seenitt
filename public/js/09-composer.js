// ── 입력창 (@ 자동완성 + 보내기) — 대화창·댓글창에 하나씩 ─────────
function mentionCandidates() {
  if (!room) return [];
  return [
    ...room.agents.map(a => ({ id: a.id, name: a.name, sub: (a.aliases && a.aliases.length ? `원래 ${a.aliases[0]} · ` : '') + nativeState(a)[1] })),
    ...activeGuests().map(g => ({ id: g.id, name: g.name, sub: '초대한 AI · ' + guestState(g)[1] })),
    { id: null, name: '모두', sub: '내 맥의 AI 모두 부르기' },
    ...callGroups().map(g => ({ id: null, name: g.name, sub: `${g.members.length}명 · ${g.members.map(id => nameOf(id)).join(', ')}` })),
  ];
}
// 묶어서 부르기: 직급(사원~부장)과 팀. 직급 창(문서함)에서 정한 것.
function callGroups() {
  if (!room || !room.ranks) return [];
  const ids = [...room.agents.map(a => a.id), ...activeGuests().map(g => g.id)];
  const groups = new Map();
  for (const id of ids) {
    const r = room.ranks[id];
    if (!r) continue;
    for (const key of [r.rank, r.team].filter(Boolean)) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(id);
    }
  }
  const order = ['부장', '과장', '대리', '사원'];
  return [...groups].map(([name, members]) => ({ name, members }))
    .sort((a, b) => (order.indexOf(a.name) + 1 || 9) - (order.indexOf(b.name) + 1 || 9) || a.name.localeCompare(b.name, 'ko'));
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
function drawCallHint(input, hint) {
  if (!room) return;
  const r = resolveCalls(input.value);
  const bang = input.id === 'input' ? bangOf(input.value) : null;
  hint.hidden = !r.grouped && !r.unknown.length && !bang;
  hint.classList.toggle('bad', !!r.unknown.length || !!(bang && bang.unknown));
  hint.textContent = r.unknown.length ? `${r.unknown.join(', ')}: 없는 이름이에요. 보내기 전에 고쳐 주세요.`
    : bang && bang.unknown ? `${bang.unknown}: 모르는 명령이에요. 이대로 보내면 보통 글로 올라가요.`
    : bang ? `답할 곳 ${bang.label}${r.grouped ? ` · 받는 사람 ${r.to.length}명: ${r.to.map(id => nameOf(id)).join(', ')}` : ''}`
    : `받는 사람 ${r.to.length}명: ${r.to.map(id => nameOf(id)).join(', ')}`;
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
// "!" 답할 곳 (서버 lib/routes.js와 같은 규칙). 글 맨 앞, 뒤에 공백·줄끝일 때만
const BANG_BASE = [
  { name: '!대화창', sub: 'AI가 대화창에 새 글로 답해요' },
  { name: '!댓글', sub: 'AI가 이 글의 댓글로 답해요' },
  { name: '!문서', sub: 'AI가 문서로 써요 (3줄 넘는 답) · !문서:폴더 로 폴더 지정' },
  { name: '!회의', sub: '회의 문서를 하나 열고, 모두의 답을 그 문서 댓글로 모아요' },
  { name: '!문서댓글 D', sub: '정한 문서의 문서 댓글로 답해요 · 예: !문서댓글 D21' },
];
function folderList() { return hashDocs.kinds || ['회의', '기획', '디자인', '코드', '보고', '개발요청', '일반']; }
function bangOf(text) {
  const m = String(text || '').match(/^!([^\s!][^\s]*)(?=\s|$)/);
  if (!m) return null;
  const tok = m[1], rest = text.slice(m[0].length);
  if (tok === '대화창') return { label: '→ 대화창' };
  if (tok === '댓글') return { label: '→ 댓글' };
  if (tok === '문서댓글') { const d = rest.match(/^\s+D?(\d{1,5})(?=\s|$)/i); return d ? { label: `→ 문서댓글 D${d[1]}` } : { unknown: '!문서댓글 (문서 번호를 적어 주세요)' }; }
  const f = tok === '문서' ? '일반' : /^문서[:：]/.test(tok) ? tok.slice(3) : tok;
  if (f === '회의') return { label: '→ 회의 문서' };
  if (folderList().includes(f) && (tok === '문서' || f !== '일반')) return { label: `→ 문서${f !== '일반' ? ` (${f})` : ''}` };
  return { unknown: `!${tok}` };
}
function bangCandidates(q) {
  const folders = folderList().filter(f => f !== '일반' && f !== '회의').map(f => ({ name: `!${f}`, sub: `문서로 · ${f} 폴더` }));
  const docsN = hashDocs.list.slice(0, 8).map(d => ({ name: `!문서댓글 D${d.no}`, sub: `${d.title} 문서 댓글로` }));
  return [...BANG_BASE, ...folders, ...docsN].filter(c => !q || c.name.slice(1).startsWith(q)).slice(0, 20)
    .map(c => ({ ...c, kind: 'bang', mark: '!', fill: c.name.endsWith(' D') ? c.name : c.name + ' ' }));
}
let hashDocs = { at: 0, list: [] };
async function loadHashDocs() {
  if (Date.now() - hashDocs.at < 60000) return false;
  hashDocs.at = Date.now();
  try { const d = await (await fetch('/api/docs')).json(); hashDocs.list = (d.docs || []).slice().sort((a, b) => b.no - a.no).slice(0, 30); hashDocs.kinds = d.kinds; } catch (_) {}
  return true;
}
// `#` 목록: 최근 글 번호 + 문서 번호
function hashCandidates(q) {
  const msgs = room.messages.map((m, i) => ({ m, no: i + 1 }))
    .filter(x => !x.m.parent && !x.m.deleted && x.m.kind === 'text' && x.m.text).slice(-40).reverse()
    .map(x => ({ kind: 'hash', name: '#' + x.no, ins: '#' + x.no, mark: '#', sub: `${nameOf(x.m.author)}: ${x.m.text.replace(/\s+/g, ' ').slice(0, 40)}` }));
  const ds = hashDocs.list.map(d => ({ kind: 'hash', name: 'D' + d.no, ins: 'D' + d.no, mark: 'D', sub: `${d.title} · ${d.status}` }));
  const all = [...ds.slice(0, 6), ...msgs];
  if (!q) return all.slice(0, 30);
  const ql = q.toLowerCase();
  return all.filter(c => c.name.toLowerCase().replace('#', '').startsWith(ql.replace(/^d(?=\d)/, 'd')) || c.name.toLowerCase().startsWith(ql) || c.sub.toLowerCase().includes(ql)).slice(0, 30);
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
  const m = text.match(/^\/([가-힣A-Za-z]+)(?:[ \t]+([\s\S]*))?$/);
  if (!m || !/[가-힣]/.test(m[1])) return null; // "/Users/..." 같은 글은 그대로 보냄
  const name = m[1]; const rest = (m[2] || '').trim();
  const cmd = COMMANDS.find(c => c.name === name);
  if (!cmd) { toast(`/${name}: 없는 명령이에요. /를 치면 쓸 수 있는 명령이 나와요`, true); return { keep: true }; }
  if (name === '인박스') { setView('mentions'); return { done: true }; }
  if (name === '문서') {
    const [title, ...body] = rest.split('\n');
    if (!title.trim()) { toast('/문서 다음에 제목을 적어 주세요', true); return { keep: true }; }
    const res = await postJson('/api/docs', { title: title.trim(), body: body.join('\n').trim(), room: ROOM });
    if (!res || res.error || !res.doc) { toast((res && res.error) || '문서를 만들지 못했어요', true); return { keep: true }; }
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
    return { send: `[승인 요청] ${rest}` };
  }
  if (name === '투표') {
    const p = parsePoll(rest);
    if (p.options.length < 2) { toast('항목을 두 개 이상 적어 주세요 · 예: /투표 짜장 짬뽕', true); return { keep: true }; }
    return { send: `[투표] ${p.question}\n${p.options.map(o => '- ' + o).join('\n')}` };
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

function makeComposer({ input, popEl, form, sendBtn, getParent, attacher }) {
  const pop = { open: false, items: [], index: 0, start: 0, end: 0 };
  // 높이는 글에 맞추고, 최대 높이를 넘을 때만 스크롤바를 보여 준다
  const size = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
    input.style.overflowY = input.scrollHeight > 160 ? 'auto' : 'hidden';
  };
  const close = () => { pop.open = false; pop.index = 0; popEl.hidden = true; };
  const draw = () => {
    popEl.hidden = false;
    popEl.innerHTML = pop.items.map((c, i) => `
      <div class="opt ${i === pop.index ? 'sel' : ''}" data-i="${i}">
        ${c.id ? charEl(c.id) : `<span class="all-mark">${esc(c.mark || '@')}</span>`}
        <div><div>${esc(c.name)}</div><small>${esc(c.sub)}</small></div>
      </div>`).join('');
    const selEl = popEl.querySelector('.opt.sel');
    if (selEl) selEl.scrollIntoView({ block: 'nearest' }); // 키보드로 내려가도 고른 줄이 보이게
  };
  const update = () => {
    const caret = input.selectionStart;
    const before = input.value.slice(0, caret);
    let items, start;
    const cm = before.match(/^\/([^\s/]*)$/); // 명령: 글 맨 앞에서만
    const bm = input.id === 'input' && before.match(/^!([^\s!]*(?: D?\d*)?)$/); // ! 답할 곳: 글 맨 앞에서만
    const hm = before.match(/(^|\s)#([^\s#]*)$/);
    const m = before.match(/(^|\s)@([^\s@]*)$/);
    if (bm) {
      loadHashDocs().then(got => { if (got && pop.open && pop.kind === 'bang') update(); });
      items = bangCandidates(bm[1]);
      start = 0;
    } else if (cm) {
      const q = cm[1];
      items = COMMANDS.filter(c => !q || c.name.startsWith(q)).map(c => ({ ...c, kind: 'cmd', mark: '/', name: '/' + c.name }));
      start = 0;
    } else if (hm) {
      loadHashDocs().then(got => { if (got && pop.open && pop.kind === 'hash') update(); });
      items = hashCandidates(hm[2]);
      start = caret - hm[2].length - 1;
    } else if (m) {
      const q = m[2].toLowerCase();
      items = mentionCandidates().filter(c => !q || c.name.toLowerCase().includes(q));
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
      const done = pop.kind === 'cmd' && e.key === 'Enter' && input.value.trim() === pop.items[pop.index].fill.trim();
      if (done) close(); // "/인박스"처럼 다 친 명령은 Enter로 바로 실행
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(pop.index); }
      if (e.key === 'Escape') { e.preventDefault(); return close(); }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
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
    if (text.startsWith('/')) {
      sending = true;
      let r;
      try { r = await runCommand(text, { parent: getParent() }); } finally { sending = false; }
      if (r && r.keep) return;
      if (r && r.done) { input.value = ''; size(); form.classList.remove('ready'); close(); return; }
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
      input.focus();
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
      const res = await fetch('/api/docs');
      if (res.status === 401) { location.href = '/login'; return; }
      docsData = await res.json();
      renderDocs();
      // 왼쪽 방 목록은 가끔만 새로 받는다
      if (!roomsList.length || Date.now() - docsRoomsAt > 10000) {
        docsRoomsAt = Date.now();
        const h = await fetch('/api/home').then(r => r.json()).catch(() => null);
        if (h && h.rooms) renderRooms(h.rooms);
      } else renderRooms(roomsList);
      return;
    }
    if (homeOn) {
      const res = await fetch('/api/home');
      if (res.status === 401) { location.href = '/login'; return; }
      home = await res.json();
      renderHome();
      checkMention(home.lastMention);
      return;
    }
    const res = await fetch(`/api/rooms/${ROOM}`);
    if (res.status === 401) { location.href = '/login'; return; }
    if (res.status === 404) { // 지워졌거나 없는 방 → 첫 방으로
      const list = await (await fetch('/api/rooms')).json();
      if (list.length && list[0].id !== ROOM) { ROOM = ''; switchRoom(list[0].id); }
      return;
    }
    render(await res.json());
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
