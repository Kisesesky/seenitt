// ── 입력창 (@ 자동완성 + 보내기) — 대화창·댓글창에 하나씩 ─────────
function mentionCandidates() {
  if (!room) return [];
  return [
    ...room.agents.map(a => ({ id: a.id, name: a.name, sub: nativeState(a)[1] })),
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
  const toks = [...String(text || '').matchAll(/(^|\s)@([^\s@]+)/g)].map(m => m[2]);
  const people = [...room.agents.map(a => ({ id: a.id, name: a.name })), ...activeGuests().map(g => ({ id: g.id, name: g.name }))];
  const departed = room.guests.filter(g => g.revoked).map(g => g.name);
  const groups = callGroups();
  const to = new Set(); const unknown = []; let grouped = false;
  for (const t of toks) {
    const lower = t.toLowerCase();
    if (/^(나|모두|all|everyone)/i.test(t)) continue;
    const g = groups.find(x => t.startsWith(x.name));
    const p = people.filter(x => lower.startsWith(x.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
    if (g && (!p || g.name.length >= p.name.length)) { grouped = true; g.members.forEach(id => to.add(id)); continue; }
    if (p) { to.add(p.id); continue; }
    if (departed.some(n => t.startsWith(n))) continue; // 나간 멤버는 따로 안내
    unknown.push('@' + t);
  }
  return { to: [...to], grouped, unknown };
}
// 입력칸 위 안내: 묶음으로 부르면 받을 사람을 미리, 모르는 이름이면 빨갛게
function drawCallHint(input, hint) {
  if (!room) return;
  const r = resolveCalls(input.value);
  hint.hidden = !r.grouped && !r.unknown.length;
  hint.classList.toggle('bad', !!r.unknown.length);
  hint.textContent = r.unknown.length ? `${r.unknown.join(', ')}: 없는 이름이에요. 보내기 전에 고쳐 주세요.`
    : `받는 사람 ${r.to.length}명: ${r.to.map(id => nameOf(id)).join(', ')}`;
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
        ${c.id ? charEl(c.id) : '<span class="all-mark">@</span>'}
        <div><div>${esc(c.name)}</div><small>${esc(c.sub)}</small></div>
      </div>`).join('');
    const selEl = popEl.querySelector('.opt.sel');
    if (selEl) selEl.scrollIntoView({ block: 'nearest' }); // 키보드로 내려가도 고른 줄이 보이게
  };
  const update = () => {
    const caret = input.selectionStart;
    const m = input.value.slice(0, caret).match(/(^|\s)@([^\s@]*)$/);
    if (!m) return close();
    const q = m[2].toLowerCase();
    const items = mentionCandidates().filter(c => !q || c.name.toLowerCase().includes(q));
    if (!items.length) return close();
    Object.assign(pop, { open: true, items, start: caret - m[2].length - 1, end: caret });
    pop.index = Math.min(pop.index, items.length - 1);
    draw();
  };
  const pick = i => {
    const c = pop.items[i];
    if (!c) return;
    const tag = '@' + c.name + ' ';
    input.value = input.value.slice(0, pop.start) + tag + input.value.slice(pop.end);
    const pos = pop.start + tag.length;
    input.focus();
    input.selectionStart = input.selectionEnd = pos;
    close();
    size();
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
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(pop.index); }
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
    const text = input.value.trim();
    if (attacher && attacher.busy()) return toast('사진을 올리는 중이에요. 잠시만요');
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
