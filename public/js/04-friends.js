// ── 오른쪽 친구 목록 ──
let friendsKey = '';
function usageText(u) {
  if (!u || !u.tokens) return '아직 사용 안 함';
  const today = u.day === new Date().toLocaleDateString('sv-SE') ? u.today || 0 : 0;
  return `오늘 ${tokens(today)} · 누적 ${tokens(u.tokens)} 토큰`;
}
function renderFriends(onMac) {
  const guests = activeGuests();
  const key = JSON.stringify([agentHealth, room.agents.map(a => [a.id, a.status, a.usage, a.look]),
    guests.map(g => [g.id, g.name, guestState(g), g.look, g.photo, g.app]), room.agents.map(a => a.photo), [...closedGroups], onMac, room.ranks]);
  if (key === friendsKey) return;
  friendsKey = key;

  $('friend-count').textContent = room.agents.length + guests.length;
  $('native-count').textContent = room.agents.length;
  $('guest-count').textContent = guests.length;
  document.querySelectorAll('.group-head').forEach(h => h.classList.toggle('closed', closedGroups.has(h.dataset.group)));
  const moreBtn = id => (onMac || isGuest(id)) ? `<button type="button" class="friend-more" data-more="${id}" title="메뉴">⋯</button>` : '';

  $('native-list').hidden = closedGroups.has('native');
  $('native-list').innerHTML = room.agents.map(a => {
    const [st, label] = nativeState(a);
    return `<div class="friend" title="${esc(a.name)} · ${esc(label)}"><div class="friend-main" data-profile="${a.id}">${charEl(a.id, st)}
      <div><div class="friend-name" style="--c:${colorOf(a.id)}">${appIcon(a.id)}${esc(a.name)}</div><div class="friend-sub" data-sub="${a.id}">${esc(friendSub(a.id))}</div></div>
      ${moreBtn(a.id)}</div></div>`;
  }).join('');

  $('guest-head').hidden = !guests.length && !onMac;
  $('guest-list').hidden = closedGroups.has('guest');
  $('guest-list').innerHTML = guests.length ? guests.map(g => {
    const [st, label] = guestState(g);
    return `<div class="friend" title="${esc(g.name)} · ${esc(label)}"><div class="friend-main" data-profile="${g.id}">${charEl(g.id, st)}
      <div><div class="friend-name" style="--c:${colorOf(g.id)}">${appIcon(g.id)}${esc(g.name)}</div><div class="friend-sub" data-sub="${g.id}">${esc(friendSub(g.id))}</div></div>
      ${moreBtn(g.id)}</div></div>`;
  }).join('') : `<div class="friend muted" style="font-size:13px">아직 없어요. 위의 <b>친구 초대</b>로 피클 같은 AI를 불러 보세요.</div>`;
}

// 친구 이름 아래 한 줄: 상태 · 마지막 활동 ('3분 전'). 1분마다 글자만 바꾼다 (목록을 다시 그리지 않음)
function friendSub(id) {
  const a = room.agents.find(x => x.id === id);
  if (a) {
    const [st, label] = nativeState(a);
    if (st !== 'ok') return label;
    const last = [...room.messages].reverse().find(m => m.author === id && !m.deleted);
    return last ? `대기 · ${ago(last.at)} 말함` : label;
  }
  const g = activeGuests().find(x => x.id === id);
  return g ? guestState(g)[1] : '';
}
setInterval(() => {
  if (!room) return;
  document.querySelectorAll('.friend-sub[data-sub]').forEach(el => {
    const t = friendSub(el.dataset.sub);
    if (el.textContent !== t) el.textContent = t;
  });
}, 60000);

async function onSideClick(e) {
  const t = e.target.closest('button');
  if (!t) {
    const row = e.target.closest('[data-profile]');
    if (row) openProfile(row.dataset.profile);
    return;
  }
  if (t.dataset.group) {
    closedGroups.has(t.dataset.group) ? closedGroups.delete(t.dataset.group) : closedGroups.add(t.dataset.group);
    saveUi();
    friendsKey = '';
    return renderFriends(room.viewer === 'mac');
  }
  if (t.dataset.app !== undefined) {
    const app = APPS.find(a => a.key === t.dataset.app);
    newApp = app ? app.key : null;
    $('invite-name').value = app ? uniqueName(app.name) : '';
    if (app) newLook = { ...app.look };
    drawAppGrid();
    updatePreview();
    $('invite-name').focus();
    return;
  }
  if (t.dataset.ctx === 'new') {
    newLook = { shape: t.dataset.shape || newLook.shape, color: t.dataset.color || newLook.color };
    return updatePreview();
  }
  if (t.dataset.more) return openProfile(t.dataset.more);
  if (t.dataset.public) {
    await postJson('/api/public', { on: t.dataset.public === '1' });
    refresh();
  }
}
$('friends-side').addEventListener('click', onSideClick);
$('invite-modal').addEventListener('click', onSideClick);

// ── ⋯ 메뉴 ──
function member(id) { return [...room.agents, ...room.guests].find(m => m.id === id); }
function isGuest(id) { return room.guests.some(g => g.id === id); }

let menuHandlers = [];
function openActionMenu({ x = 0, y = 0, anchor = null, title = '', quickHtml = '', items = [], onQuick = null, id = '' }) {
  const menu = $('menu');
  menuHandlers = [];
  menu.dataset.id = id;
  menu.dataset.mode = 'action';
  const rows = items.map(it => {
    if (it.hr) return '<hr>';
    const idx = menuHandlers.push(it.onClick) - 1;
    return `<button type="button" data-midx="${idx}" class="${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled' : ''}${it.title ? ` title="${esc(it.title)}"` : ''}>${esc(it.label)}</button>`;
  }).join('');
  if (!rows && !quickHtml) return;
  menu.innerHTML = `<div class="menu-handle" aria-hidden="true"></div>${title ? `<div class="menu-title">${esc(title)}</div>` : ''}${quickHtml ? `<div class="menu-quick">${quickHtml}</div>` : ''}${rows}`;
  menu._onQuick = onQuick;
  menu.hidden = false;
  document.body.classList.add('menu-open');
  if (window.matchMedia('(max-width: 760px)').matches) {
    menu.style.top = '';
    menu.style.left = '';
  } else {
    const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { bottom: y, right: x + menu.offsetWidth };
    menu.style.top = `${Math.max(8, Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8))}px`;
    menu.style.left = `${Math.max(8, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8))}px`;
  }
}

function openMenu(btn, id) {
  const menu = $('menu');
  if (!menu.hidden && menu.dataset.mode === 'friend' && menu.dataset.id === id) return closeMenu();
  const g = isGuest(id) ? member(id) : null;
  const m = member(id);
  const mac = room.viewer === 'mac';
  const items = [];
  if (g) items.push({ label: `${g.name}의 답 붙여넣기`, onClick: () => pasteModal(id) });
  if (g && mac) items.push({ hr: true });
  if (mac) items.push({ label: g ? '아이콘·캐릭터 변경' : '캐릭터 변경', onClick: () => lookModal(id) });
  if (g && mac) {
    items.push({ label: '초대 문구 복사', disabled: !g.invite, title: g.invite ? '' : '외부 공개를 켜면 쓸 수 있어요', onClick: () => copyInvite(id) });
    items.push({ hr: true });
    items.push({ label: '내보내기', danger: true, onClick: () => kickModal(id, 1) });
  }
  if (!items.length) return;
  openActionMenu({
    anchor: btn && btn.getBoundingClientRect ? btn : null,
    x: btn && btn.x || 0,
    y: btn && btn.y || 0,
    title: m ? m.name : '',
    items,
    id,
  });
  menu.dataset.mode = 'friend';
}
function closeMenu() {
  const menu = $('menu');
  menu.hidden = true;
  menu._onQuick = null;
  menuHandlers = [];
  document.body.classList.remove('menu-open');
}
document.addEventListener('click', e => {
  if (!$('menu').hidden && !e.target.closest('#menu') && !e.target.closest('[data-more]')) closeMenu();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMenu(); closeModal(); } });

$('menu').addEventListener('click', async e => {
  const q = e.target.closest('[data-qact]');
  if (q && $('menu')._onQuick) {
    const fn = $('menu')._onQuick;
    const val = q.dataset.qact;
    closeMenu();
    return fn(val);
  }
  const t = e.target.closest('button[data-midx]');
  if (!t || t.disabled) return;
  const fn = menuHandlers[Number(t.dataset.midx)];
  closeMenu();
  if (fn) await fn();
});
// 친구 목록에서 우클릭하면 같은 메뉴
$('friends-side').addEventListener('contextmenu', e => {
  const row = e.target.closest('.friend');
  const more = row && row.querySelector('[data-more]');
  if (!more) return;
  e.preventDefault();
  openMenu({ x: e.clientX, y: e.clientY }, more.dataset.more);
});

// 직접 글을 못 쓰는 AI의 답을 대신 올리기 (그 AI가 쓴 글로 보인다)
function pasteModal(id) {
  const g = member(id);
  if (!g) return;
  openModal(`<h4>${esc(g.name)}의 답 붙여넣기</h4>
    <p class="muted" style="font-size:13px">${esc(g.name)}에게 받은 답을 그대로 붙여넣으면 ${esc(g.name)}이(가) 쓴 글로 올라가요. 댓글이나 [문서 작성] 줄도 그대로 처리돼요.</p>
    <textarea id="paste-text" style="min-height:200px" placeholder="여기에 붙여넣기"></textarea>
    <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
      <input id="paste-reply" inputmode="numeric" placeholder="댓글로 달 글 번호 (선택)" style="flex:1">
      <button type="button" class="ghost" id="paste-clip" style="white-space:nowrap">클립보드에서</button>
    </div>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="primary" id="paste-go">${esc(g.name)} 이름으로 올리기</button></div>`);
  $('paste-text').focus();
  $('paste-clip').onclick = async () => {
    try { $('paste-text').value = await navigator.clipboard.readText(); }
    catch (_) { toast('클립보드를 읽지 못했어요. 입력칸에 직접 붙여넣어 주세요', true); }
  };
  $('paste-go').onclick = async () => {
    const text = $('paste-text').value.trim();
    if (!text) return toast('붙여넣을 내용이 없어요', true);
    const res = await postJson(`/api/rooms/${ROOM}/invites/${id}/paste`, { text, replyTo: $('paste-reply').value });
    if (res.error) return toast(res.error, true);
    closeModal();
    if (res.room) render(res.room);
    toast(res.duplicate ? '이미 올라간 글이에요' : res.no ? `${g.name} 글로 올렸어요 (#${res.no})` : '문서함에 반영했어요');
  };
}

async function copyInvite(id) {
  const g = member(id);
  try { await navigator.clipboard.writeText(g.invite); toast(`${g.name} 초대 문구를 복사했어요`); }
  catch (_) { toast('복사하지 못했어요. 다시 시도해 주세요', true); }
}

// ── 공지 · 이동 · 저장 · 검색 · 정리 · 내보내기 ─────────────
// 안 읽은 호출: AI가 @나·@모두로 부른 글 중 아직 열어 보지 않은 것 (최근 3일). 확인 기록은 서버에 둬서 기기가 달라도 같다.
// 친구 목록에 직급·팀 (문서함 직급 창에서 정한 것)
function rankTag(id) {
  const r = room.ranks && room.ranks[id];
  return r ? `<span class="rank-tag">${esc(r.rank)}${r.team ? ` · ${esc(r.team)}` : ''}</span>` : '';
}
// 내 글 고치기 ('수정됨' 표시)
function editModal(m) {
  openModal(`<h4>글 고치기</h4>
    <textarea id="edit-text" style="min-height:160px">${esc(m.text)}</textarea>
    <p class="muted" style="font-size:12.5px">고치면 글 옆에 '수정됨'이 붙어요. 이미 읽은 AI에게는 다시 알리지 않아요.</p>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="primary" id="edit-go">저장</button></div>`, { wide: true });
  const ta = $('edit-text'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  $('edit-go').onclick = async () => {
    const text = ta.value.trim();
    if (!text) return toast('내용이 비어 있어요', true);
    const res = await postJson(`/api/rooms/${ROOM}/messages/${m.id}/edit`, { text });
    if (res.error) return toast(res.error, true);
    closeModal(); render(res); toast('고쳤어요');
  };
}

// 긴 대화 글을 문서로 옮기기: 문서함에 남기고, 초대 AI도 자기 주소로 글자 그대로 읽을 수 있다
function toDocModal(m) {
  const first = (m.text || '').split('\n').map(l => l.replace(/^[#>*\-\s\d.]+/, '').replace(/\*\*/g, '').trim()).find(Boolean) || '';
  openModal(`<h4>문서로 옮기기</h4>
    <p class="muted" style="font-size:13px">#${noOf(m.id)} ${esc(nameOf(m.author))}의 글을 문서함에 문서로 만들어요. 대화창 글 아래에는 문서 링크가 붙고, 초대 AI는 자기 주소로 문서를 읽을 수 있어요.</p>
    <div class="doc-form" style="display:grid;gap:10px">
      <label style="display:grid;gap:4px;font-size:12.5px;color:var(--muted)">제목<input id="td-title" value="${esc(first.slice(0, 60))}"></label>
      <label style="display:grid;gap:4px;font-size:12.5px;color:var(--muted)">종류<select id="td-kind"><option>보고</option><option>일반</option><option>회의록</option><option>개발요청</option></select></label>
    </div>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="primary" id="td-go">문서 만들기</button></div>`);
  $('td-title').focus(); $('td-title').select();
  $('td-go').onclick = async () => {
    const title = $('td-title').value.trim();
    if (!title) return toast('제목을 적어 주세요', true);
    const res = await postJson(`/api/rooms/${ROOM}/messages/${m.id}/todoc`, { title, kind: $('td-kind').value });
    if (res.error) return toast(res.error, true);
    closeModal();
    render(res.room);
    toast(`문서 D${res.no}로 만들었어요`);
  };
}
function unreadCalls() {
  const seen = new Set(room.callsSeen || []);
  const since = Date.now() - 3 * 86400000;
  return room.messages.filter(m => mentionsMe(m) && !seen.has(m.id) && Date.parse(m.at) > since);
}
function renderCalls() {
  if (typeof syncCallsNav === 'function') syncCallsNav();
  const list = homeOn || docsOn || view === 'mentions' ? [] : unreadCalls(); // 받은편지함을 보는 중엔 띠를 안 띄움
  $('calls-bar').hidden = !list.length;
  if (!list.length) return;
  const first = list[0];
  $('calls-bar').innerHTML = `<b>안 읽은 호출 ${list.length}</b><span class="who">${esc(nameOf(first.author))}: ${esc(plainText(first.text).slice(0, 60))}</span>
    <button type="button" class="go" data-call="next">다음 보기</button><button type="button" data-call="all">모두 확인</button>`;
}
async function markCalls(ids) {
  room.callsSeen = [...(room.callsSeen || []), ...ids];
  renderCalls();
  await postJson(`/api/rooms/${ROOM}/calls-seen`, { ids });
}
$('calls-bar').addEventListener('click', e => {
  const b = e.target.closest('[data-call]');
  if (!b) return;
  const list = unreadCalls();
  if (b.dataset.call === 'all') return markCalls(list.map(m => m.id));
  const m = list[0];
  if (!m) return;
  if (view !== 'chat') setView('chat');
  if (!room.messages.some(x => x.id === m.id && !x.deleted)) toast('그 글은 지워졌어요', true);
  else jumpTo(m.id);
  markCalls([m.id]);
});

function renderPin() {
  const m = room.pinned && room.messages.find(x => x.id === room.pinned);
  $('pin-bar').hidden = !m;
  if (!m) return;
  $('pin-bar').innerHTML = `<b>공지</b><span class="muted">${esc(nameOf(m.author))}</span>
    <span class="pin-text">${esc(m.text || '(사진)')}</span>
    ${room.viewer === 'mac' ? '<button type="button" id="unpin" title="공지 내리기">×</button>' : ''}`;
}
$('pin-bar').addEventListener('click', async e => {
  if (e.target.id === 'unpin') {
    render(await postJson(`/api/rooms/${ROOM}/pin`, { id: null }));
    return toast('공지를 내렸어요');
  }
  if (room.pinned) jumpTo(room.pinned);
});

// 메시지로 이동해서 잠깐 반짝이게
function jumpTo(id) {
  const m = room.messages.find(x => x.id === id);
  if (!m) return;
  if (view !== 'chat') setView('chat'); // 다른 보기가 대화를 가리고 있으면 대화로
  if (m.parent) openThread(m.parent);
  requestAnimationFrame(() => {
    const el = document.querySelector(`${m.parent ? '#thread-log' : '#log'} [data-mid="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  });
}

function noteMsgItem(m, q) {
  let text = esc(m.text || '(사진)');
  if (q) text = text.replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), s => `<mark>${s}</mark>`);
  return `<div class="note-item jump" data-jump="${m.id}">
    <div><div class="txt">${text}</div>
    <div class="meta">#${noOf(m.id)} · ${m.author === 'me' ? '나' : `${charEl(m.author)}${esc(nameOf(m.author))}`} · ${whenLabel(m.at)}${m.parent ? ' · 댓글' : ''}</div></div></div>`;
}
function renderSaved() {
  const saved = room.messages.filter(m => m.saved && !m.deleted);
  $('cnt-saved').textContent = saved.length || '';
  $('saved-list').innerHTML = saved.reverse().map(m => noteMsgItem(m)).join('') || '<div class="muted hint">저장한 글이 없어요.</div>';
}
function renderSearch() {
  const q = $('search-text').value.trim();
  if (!q) { $('search-list').innerHTML = ''; return; }
  const ql = q.toLowerCase();
  const hits = room.messages.filter(m => !m.deleted && m.kind === 'text'
    && ((m.text || '').toLowerCase().includes(ql) || nameOf(m.author).toLowerCase().includes(ql))).reverse().slice(0, 50);
  $('search-list').innerHTML = hits.map(m => noteMsgItem(m, q)).join('') || '<div class="muted hint">찾는 말이 없어요.</div>';
}
$('search-text').addEventListener('input', renderSearch);
$('search-form').addEventListener('submit', e => e.preventDefault());
$('notes-side').addEventListener('click', e => {
  const j = e.target.closest('[data-jump]');
  if (j) jumpTo(j.dataset.jump);
});

// AI에게 대화 정리 부탁
$('summary-btn').addEventListener('click', async () => {
  const id = $('summary-agent').value;
  const a = room.agents.find(x => x.id === id);
  if (!a) return;
  render(await postJson(`/api/rooms/${ROOM}/messages`, {
    text: `@${a.name} 지금까지 대화를 짧게 정리해 줘. 남은 일은 [할 일]로, 꼭 기억할 것은 [기억]으로 남겨 줘.`,
  }));
  $('log').scrollTop = $('log').scrollHeight;
  toast(`${josa(a.name, '에게', '에게')} 정리를 부탁했어요`);
});

// 대화 내보내기 (.md 파일)
$('export-btn').addEventListener('click', () => {
  const line = m => {
    const who = nameOf(m.author);
    const when = new Date(m.at).toLocaleString('ko-KR');
    if (m.kind === 'system') return `> ${m.text}`;
    const photos = (m.attachments || []).map(f => `\n  - 사진: ${location.origin}/uploads/${f}`).join('');
    return `- **#${noOf(m.id)} ${who}** (${when})${m.deleted ? ' _삭제됨_' : ''}\n  ${(m.text || '').replace(/\n/g, '\n  ')}${photos}`;
  };
  const top = room.messages.filter(m => !m.parent && m.kind !== 'gone');
  const parts = [`# ${room.name}`, `내보낸 시각: ${new Date().toLocaleString('ko-KR')}`, '', '## 대화'];
  for (const m of top) {
    parts.push(line(m));
    for (const r of room.messages.filter(x => x.parent === m.id && x.kind !== 'gone')) parts.push('  ' + line(r).replace(/\n/g, '\n  ') + ' _(댓글)_');
  }
  if ((room.todos || []).length) parts.push('', '## 할 일', ...room.todos.map(t => `- [${t.done ? 'x' : ' '}] ${t.text}`));
  if ((room.memories || []).length) parts.push('', '## 기억', ...room.memories.map(m => `- ${m.text}`));
  const blob = new Blob([parts.join('\n')], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${room.name}-${new Date().toLocaleDateString('sv-SE')}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('대화를 파일로 저장했어요');
});

// 사진 첨부 (입력창마다 하나씩)
function makeAttacher({ btn, input, strip, textarea }) {
  const files = [];
  let uploading = 0;
  const draw = () => {
    strip.hidden = !files.length && !uploading;
    setTimeout(() => strip.nextElementSibling && strip.nextElementSibling.dispatchEvent(new Event('ready-check')));
    strip.innerHTML = files.map((f, i) => `<div class="thumb"><img src="/uploads/${f}" alt=""><button type="button" data-rm="${i}">×</button></div>`).join('')
      + (uploading ? `<span class="uploading">사진 올리는 중… (${uploading})</span>` : '');
  };
  async function add(list) {
    for (const file of list) {
      if (!file.type.startsWith('image/')) { toast('사진만 보낼 수 있어요', true); continue; }
      if (files.length + uploading >= 8) { toast('사진은 한 번에 8장까지예요', true); break; }
      uploading++; draw();
      try {
        const data = await shrinkImage(file, 1600, true);
        const res = await postJson(`/api/rooms/${ROOM}/upload`, { data });
        if (res.error) toast(res.error, true); else files.push(res.file);
      } catch (_) {
        toast('사진을 읽지 못했어요', true);
      } finally {
        uploading--; draw();
      }
    }
  }
  btn.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
  strip.addEventListener('click', e => { if (e.target.dataset.rm) { files.splice(Number(e.target.dataset.rm), 1); draw(); } });
  textarea.addEventListener('paste', e => {
    const imgs = [...(e.clipboardData || {}).items || []].filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
    if (imgs.length) { e.preventDefault(); add(imgs); }
  });
  return { take: () => { const out = files.splice(0); draw(); return out; }, busy: () => uploading > 0 };
}
