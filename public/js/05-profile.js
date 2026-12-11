// ── 내 프로필 (이름·아바타) ──
let meDraft = null;
function renderMeRow() {
  if (!room) return;
  $('me-avatar').innerHTML = myAvatar();
  $('me-name-label').textContent = myName();
}
function meModal() {
  const me = room.me || {};
  meDraft = meDraft || { look: me.look || null };
  const look = meDraft.look || { shape: 'circle', color: 'blue' };
  const onMac = room.viewer === 'mac';
  openModal(`<h4>내 프로필</h4>
    <div class="me-big">${meDraft.look ? `<span class="char">${charSvg(meDraft.look)}</span>` : myAvatar()}</div>
    <input id="me-name-input" maxlength="20" placeholder="내 이름 (비우면 '나')" value="${esc(me.name || '')}" ${onMac ? '' : 'disabled'}>
    <div class="muted" style="font-size:12px;margin-top:-6px">대화창에 이 이름으로 보여요. AI에게도 방 주인 이름으로 알려 주고, 부를 때는 계속 @나를 써요.</div>
    <div class="set-title" style="margin:0">캐릭터</div>
    <div class="pick-row">${Object.keys(BODIES).map(sh => `<button type="button" data-me-shape="${sh}" class="${meDraft.look && meDraft.look.shape === sh ? 'on' : ''}">${charSvg({ shape: sh, color: look.color })}</button>`).join('')}</div>
    <div class="pick-row">${Object.keys(COLORS).map(c => `<button type="button" class="sw ${meDraft.look && meDraft.look.color === c ? 'on' : ''}" data-me-color="${c}" style="--sw:${COLORS[c]}" aria-label="${c}"></button>`).join('')}</div>
    <div class="profile-actions">
      <button type="button" data-modal="me-photo" ${onMac ? '' : 'disabled'}>사진으로 바꾸기 <small>사진이 있으면 캐릭터보다 먼저 보여요</small></button>
      ${me.photo ? '<button type="button" data-modal="me-photo-clear">사진 지우기</button>' : ''}
      ${me.look || meDraft.look ? '<button type="button" data-modal="me-look-clear">기본 \'나\' 아이콘으로</button>' : ''}
    </div>
    <div class="modal-actions">
      <button type="button" class="ghost" data-modal="me-cancel">취소</button>
      <button type="button" class="primary" data-modal="me-save" ${onMac ? '' : 'disabled'}>저장</button>
    </div>${onMac ? '' : '<div class="muted" style="font-size:12px">내 프로필은 맥에서만 바꿀 수 있어요.</div>'}`);
}
async function saveMe() {
  const body = { name: $('me-name-input').value, look: meDraft.look || null };
  const res = await postJson('/api/me', body);
  if (res.error) return toast(res.error, true);
  room.me = res.me; meDraft = null; logKey = threadKey = '';
  closeModal(); renderMeRow(); renderLog(); toast('내 프로필을 바꿨어요');
}
$('me-edit').addEventListener('click', () => { meDraft = null; meModal(); });
document.addEventListener('click', e => { if (e.target.closest('[data-me-profile]')) { meDraft = null; meModal(); } });
$('modal-box').addEventListener('click', e => {
  const sh = e.target.closest('[data-me-shape]'), co = e.target.closest('[data-me-color]');
  if (!sh && !co) return;
  const cur = meDraft.look || { shape: 'circle', color: 'blue' };
  meDraft.look = { shape: sh ? sh.dataset.meShape : cur.shape, color: co ? co.dataset.meColor : cur.color };
  const name = $('me-name-input').value;
  meModal(); $('me-name-input').value = name;
});
const mePhotoInput = document.createElement('input');
mePhotoInput.type = 'file'; mePhotoInput.accept = 'image/*';
mePhotoInput.addEventListener('change', async () => {
  const file = mePhotoInput.files[0]; mePhotoInput.value = '';
  if (!file) return;
  try {
    const res = await postJson('/api/me/photo', { data: await shrinkImage(file, 256) });
    if (res.error) return toast(res.error, true);
    room.me = res.me; logKey = ''; renderMeRow(); renderLog(); meModal(); toast('사진을 바꿨어요');
  } catch (_) { toast('사진을 읽지 못했어요', true); }
});

// ── 사용 한도 (5시간 · 주간) ──
let limitsData = null;
async function loadLimits(force) {
  try { limitsData = await (await fetch('/api/limits' + (force ? '?force=1' : ''))).json(); friendsKey = ''; } catch (_) {}
}
loadLimits(); setInterval(loadLimits, 60000);
function resetLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso), mins = Math.round((d - Date.now()) / 60000);
  if (mins <= 0) return '곧 초기화';
  if (mins < 60) return `${mins}분 뒤 초기화`;
  if (mins < 1440) return `${Math.floor(mins / 60)}시간 ${mins % 60}분 뒤 초기화`;
  return `${d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' })} ${time(iso)} 초기화`;
}
function limBar(label, w, { remain = false } = {}) {
  if (!w) return '';
  const used = Math.max(0, Math.min(100, w.used));
  const cls = used >= 90 ? 'high' : used >= 70 ? 'mid' : '';
  const pct = remain ? `${100 - used}% 남음` : `${used}% 사용`;
  return `<div class="lim"><div class="lim-top"><span>${label}</span><b>${pct}</b></div>
    <div class="lim-bar"><i class="${cls}" style="width:${used}%"></i></div>${remain ? '' : `<small>${esc(resetLabel(w.resetsAt))}</small>`}</div>`;
}
// 친구 목록용: 5시간 남은 % + 막대 한 줄
function limitMini(id) {
  const l = limitsData && limitsData[id];
  if (!l) return '';
  if (l.today) return `<div class="friend-sub">오늘 ${l.today.requests}회 요청</div>`;
  if (l.five) return limBar('5시간', l.five, { remain: true });
  if (l.hit) return `<div class="friend-sub" style="color:var(--error)">한도 도달${l.hit.resets ? ` · ${esc(l.hit.resets)} 풀림` : ''}</div>`;
  return '';
}
// 프로필용: 5시간·주간 사용 % 막대
function limitFull(id) {
  const l = limitsData && limitsData[id];
  if (!l) return '<div class="loader-bar-wrap" role="status" aria-label="사용 한도를 불러오는 중"><div class="loader-bar"><span class="loader-worm"></span></div><div class="muted" style="font-size:12px">사용 한도를 불러오는 중…</div></div>';
  if (l.today) return `<div class="lim"><div class="lim-top"><span>오늘 요청</span><b>${l.today.requests}회 · ${l.today.tokens.toLocaleString()} 토큰</b></div><small>${esc(l.note || '')}</small></div>`
    + (l.hit ? `<div style="color:var(--error);font-size:12.5px">한도에 걸렸어요</div>` : '');
  const parts = [limBar('5시간 사용량', l.five), limBar('주간 사용량', l.week)].filter(Boolean).join('');
  const hit = l.hit ? `<div style="color:var(--error);font-size:12.5px">한도에 걸렸어요${l.hit.resets ? ` · ${esc(l.hit.resets)}에 풀려요` : ''}</div>` : '';
  const note = l.asOf ? `<small class="muted">마지막으로 쓴 ${esc(ago(l.asOf))} 기준</small>` : '';
  return parts ? parts + hit + note : hit + `<div class="muted" style="font-size:12.5px">${esc(l.error || '사용 한도 정보가 없어요')}</div>`;
}

// ── 고정 메시지 (여러 개) ──
function openPins(anchor) {
  const pop = $('pins-pop');
  if (!pop.hidden) { pop.hidden = true; return; }
  drawPins();
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  pop.style.top = (r.bottom + 8) + 'px';
  pop.style.left = Math.max(10, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 10)) + 'px';
}
function drawPins() {
  const list = (room.pins || []).map(id => room.messages.find(m => m.id === id)).filter(m => m && !m.deleted).reverse();
  $('pins-pop').innerHTML = `<h5>고정된 메시지 ${list.length}</h5>` + (list.length ? list.map(m => `
    <div class="pin-item"><div class="pm"><b style="color:${m.author === 'me' ? 'var(--text)' : colorOf(m.author)}">${esc(nameOf(m.author))}</b> · #${noOf(m.id)} · ${esc(whenLabel(m.at))}${room.pinned === m.id ? '<span class="pin-badge">공지</span>' : ''}</div>
      <div class="pt">${esc(m.text || '(사진)')}</div>
      <div class="pa"><button type="button" class="ghost small" data-pin-go="${m.id}">이동</button>
        ${m.parent ? '' : `<button type="button" class="ghost small" data-pin-notice="${m.id}">${room.pinned === m.id ? '공지 내리기' : '공지로 올리기'}</button>`}
        <button type="button" class="ghost small" data-pin-off="${m.id}">고정 해제</button></div></div>`).join('')
    : '<div class="muted" style="font-size:13px;padding:4px 6px 8px">고정된 메시지가 없어요. 글에 마우스를 올리고 핀 아이콘을 누르면 여기에 모여요.</div>');
}
$('pins-btn').addEventListener('click', e => openPins(e.currentTarget));
document.addEventListener('mousedown', e => { if (!$('pins-pop').hidden && !e.target.closest('#pins-pop, #pins-btn')) $('pins-pop').hidden = true; });
$('pins-pop').addEventListener('click', async e => {
  const go = e.target.closest('[data-pin-go]'), off = e.target.closest('[data-pin-off]'), nt = e.target.closest('[data-pin-notice]');
  if (go) { $('pins-pop').hidden = true; setView('chat'); return jumpTo(go.dataset.pinGo); }
  if (off) { render(await postJson(`/api/rooms/${ROOM}/pins`, { id: off.dataset.pinOff })); drawPins(); return toast('고정을 풀었어요'); }
  if (nt) {
    const on = room.pinned !== nt.dataset.pinNotice;
    render(await postJson(`/api/rooms/${ROOM}/pin`, { id: on ? nt.dataset.pinNotice : null }));
    drawPins(); return toast(on ? '공지로 올렸어요' : '공지를 내렸어요');
  }
});

// ── 친구 프로필 ─────────────────────────────────────────
const INTERVALS = [1, 2, 3, 5, 10, 15, 30, 60];
let profileId = null;
function lastActivity(id) {
  const m = [...room.messages].reverse().find(x => x.author === id);
  return m ? new Date(m.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '없음';
}
function openProfile(id) {
  profileId = id;
  postsShown = 20;
  postsOpen = false;
  closeMenu();
  drawProfile();
}
function drawProfile() {
  const id = profileId;
  const m = member(id);
  if (!m) return closeModal();
  const guest = isGuest(id);
  const onMac = room.viewer === 'mac';
  const [st, label] = guest ? guestState(m) : nativeState(m);
  const interval = guest ? `
    <div class="row">확인 주기
      <select id="profile-interval">${INTERVALS.map(n => `<option value="${n}" ${n === m.interval ? 'selected' : ''}>${n}분마다</option>`).join('')}</select>
      <span class="muted">${m.observed ? `실제로는 약 ${m.observed}분마다 와요` : '실제 주기는 몇 번 확인한 뒤에 보여요'}</span>
    </div>
    <div class="muted" style="font-size:12px">주기를 바꾸면 ${esc(josa(m.name, '이', '가'))} 다음에 방을 확인할 때 부탁이 전달돼요. 실제로 바꿀 수 있는지는 그 AI에 따라 달라요.</div>` : '';
  const info = `
    <div class="profile-head">${charEl(id, st)}
      <div><h4>${appIcon(id)}${esc(m.name)}</h4><div class="muted" style="font-size:13px">${rankTag(id)}${guest ? '초대한 AI' : '내 맥의 AI'} · ${label}</div></div>
    </div>
    <div class="profile-stats">
      <div>이 방에서 쓴 글 <b>${m.posts || 0}개</b> · 마지막 활동 ${lastActivity(id)}</div>
      ${guest ? '' : limitFull(id)}
      ${interval}
      ${guest && m.invite ? `<div class="invite-link-box"><span class="muted">초대 링크</span><code class="mono">${esc(inviteUrlOf(m))}</code></div>` : ''}
    </div>
    ${postsToggle(id)}
    <div class="profile-actions">
      ${(m.posts || 0) ? `<button type="button" class="danger" data-modal="wipe-author" data-id="${id}">이 방에 쓴 글 모두 지우기 <small>완전히 지워요 · 되돌릴 수 없어요</small></button>` : ''}
      <button type="button" data-p="mention">말 걸기 <small>입력창에 @${esc(m.name)}를 넣어요</small></button>
      ${guest ? `
      <button type="button" data-p="copy-url" ${m.invite ? '' : 'disabled'}>초대 링크 복사 <small>${m.invite ? '접속 주소만 바로 복사해요' : '외부 공개를 켜면 쓸 수 있어요'}</small></button>
      <button type="button" data-p="copy" ${m.invite ? '' : 'disabled'}>초대 문구 복사 <small>${m.invite ? '안내 문구와 링크를 함께 복사해요' : '외부 공개를 켜면 쓸 수 있어요'}</small></button>
      <button type="button" data-p="relink">새 링크 만들기 <small>주소가 새거나 기한이 지났을 때 · 예전 주소는 바로 막혀요</small></button>` : ''}
      ${onMac ? `
      <button type="button" data-p="photo">사진 바꾸기 <small>내 사진 파일로 프로필을 바꿔요</small></button>
      ${m.photo ? '<button type="button" data-p="photo-clear">사진 지우고 캐릭터로 돌아가기</button>' : ''}
      <button type="button" data-p="look">${guest ? '아이콘·캐릭터 바꾸기' : '캐릭터 바꾸기'}</button>
      ${guest ? '' : `<button type="button" data-p="nick">부르는 이름 바꾸기 <small>${m.baseName && m.baseName !== m.name ? `원래 이름 ${esc(m.baseName)} · ` : ''}모든 방·문서함에 같이 바뀌어요</small></button>`}
      ${guest ? `<button type="button" data-p="rename">이름 바꾸기 <small>바뀐 이름은 ${esc(m.name)}에게도 전달돼요</small></button>` : ''}` : ''}
      ${guest ? '<button type="button" class="danger" data-p="kick">내보내기</button>' : ''}
    </div>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">닫기</button></div>`;
  // '쓴 글'을 펼치면 창이 가로로 넓어지고 오른쪽에 목록이 나온다
  openModal(postsOpen ? `<div class="p-wide"><div class="p-left">${info}</div><div class="p-right">${postsHtml(id)}</div></div>` : info, { wide: postsOpen });
}

// 프로필: 이 AI가 이 방에 쓴 글 (최근 순). 누르면 그 글 자리로 이동
let postsShown = 20;
let postsOpen = false;
function postsToggle(id) {
  const n = room.messages.filter(m => m.author === id && !m.deleted && m.kind !== 'system' && m.kind !== 'gone').length;
  return `<button type="button" class="posts-toggle ${postsOpen ? 'on' : ''}" data-modal="toggle-posts" ${n ? '' : 'disabled'}>
    <span>쓴 글 <b>${n}개</b></span><span class="muted">${n ? (postsOpen ? '접기 ‹' : '목록 보기 ›') : '아직 없어요'}</span></button>`;
}
function postsHtml(id) {
  const list = room.messages.filter(m => m.author === id && !m.deleted && m.kind !== 'system' && m.kind !== 'gone').reverse();
  if (!list.length) return '<div class="p-posts"><div class="set-title">쓴 글</div><div class="muted" style="font-size:13px">이 방에 쓴 글이 아직 없어요.</div></div>';
  return `<div class="p-posts"><div class="set-title">쓴 글 <span class="muted" style="font-weight:400">${list.length}개 · 누르면 그 자리로 가요</span></div>
    <div class="p-list">${list.slice(0, postsShown).map(m => {
      const parent = m.parent && room.messages.find(x => x.id === m.parent);
      return `<button type="button" class="p-item" data-post="${m.id}">
        <span class="pm">#${noOf(m.id)} · ${esc(whenLabel(m.at))}${parent ? ` · <b>#${noOf(parent.id)}</b>의 댓글` : ''}${m.kind === 'error' ? ' · 오류' : ''}</span>
        <span class="pt">${esc((m.text || '(사진)').slice(0, 200))}</span></button>`;
    }).join('')}</div>
    ${list.length > postsShown ? `<button type="button" class="ghost small" data-modal="more-posts">더 보기 (${list.length - postsShown}개 더)</button>` : ''}</div>`;
}
$('modal-box').addEventListener('click', e => {
  const it = e.target.closest('[data-post]');
  if (!it) return;
  closeModal();
  setView('chat');
  jumpTo(it.dataset.post);
});

$('modal-box').addEventListener('change', async e => {
  if (e.target.id !== 'profile-interval') return;
  const data = await postJson(`/api/rooms/${ROOM}/members/${profileId}/profile`, { interval: Number(e.target.value) });
  if (data.error) return toast(data.error, true);
  render(data);
  toast(`확인 주기를 ${e.target.value}분으로 부탁했어요`);
});

$('modal-box').addEventListener('click', async e => {
  const t = e.target.closest('button[data-p]');
  if (!t || t.disabled) return;
  const id = profileId;
  const m = member(id);
  const p = t.dataset.p;
  if (p === 'mention') {
    closeModal();
    const input = $('input');
    input.value = (input.value ? input.value.trimEnd() + ' ' : '') + '@' + m.name + ' ';
    input.focus();
    return;
  }
  if (p === 'photo') return $('photo-input').click();
  if (p === 'photo-clear') {
    render(await postJson(`/api/rooms/${ROOM}/members/${id}/photo`, { data: '' }));
    drawProfile();
    return toast('사진을 지웠어요');
  }
  if (p === 'look') return lookModal(id);
  if (p === 'copy-url') return copyInviteUrl(id);
  if (p === 'copy') return copyInvite(id);
  if (p === 'kick') return kickModal(id, 1);
  if (p === 'relink') {
    openModal(`
      <h4>${esc(m.name)} 새 링크 만들기</h4>
      <p>지금 주소는 바로 막히고 새 주소가 만들어져요. 기한도 오늘부터 다시 계산돼요.</p>
      <ul class="modal-list"><li>새 초대 문구를 자동으로 복사해 드려요.</li>
        <li>${esc(m.name)} 앱에 새 초대 문구를 붙여 넣어 주세요. 그 전까지는 방을 읽지 못해요.</li></ul>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="back-profile">취소</button>
        <button type="button" class="primary" data-modal="do-relink">새 링크 만들기</button>
      </div>`);
    return;
  }
  if (p === 'nick') {
    openModal(`
      <h4>부르는 이름 바꾸기</h4>
      <input id="nick-input" value="${esc(m.name)}" maxlength="12" placeholder="${esc(m.baseName || m.name)}">
      <div class="muted" style="font-size:12px">@새 이름과 @${esc(m.baseName || m.name)} 둘 다 ${esc(m.baseName || m.name)}를 불러요. 비우면 원래 이름으로 돌아가요.</div>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="back-profile">취소</button>
        <button type="button" class="primary" id="nick-save">저장</button>
      </div>`);
    const input = $('nick-input');
    input.focus(); input.select();
    const save = async () => {
      const data = await postJson(`/api/agent-name?room=${ROOM}`, { id: profileId, name: input.value.trim() });
      if (data.error) return toast(data.error, true);
      render(data); drawProfile();
      toast(input.value.trim() ? `호칭을 ${input.value.trim()}(으)로 바꿨어요` : '원래 이름으로 돌렸어요');
    };
    $('nick-save').addEventListener('click', save);
    input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) save(); });
  }
  if (p === 'rename') {
    openModal(`
      <h4>이름 바꾸기</h4>
      <input id="rename-input" value="${esc(m.name)}" maxlength="20">
      <div class="muted" style="font-size:12px">${esc(josa(m.name, '이', '가'))} 다음에 방을 확인할 때 바뀐 이름을 알려 줘요.</div>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="back-profile">취소</button>
        <button type="button" class="primary" data-modal="save-name">저장</button>
      </div>`);
    const input = $('rename-input');
    input.focus();
    input.select();
    input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) document.querySelector('[data-modal="save-name"]').click(); });
  }
});

// 사진 고르기 → 256px로 줄여서 올린다
$('photo-input').addEventListener('change', async () => {
  const file = $('photo-input').files[0];
  $('photo-input').value = '';
  if (!file) return;
  try {
    const data = await shrinkImage(file, 256);
    const res = await postJson(`/api/rooms/${ROOM}/members/${profileId}/photo`, { data });
    if (res.error) return toast(res.error, true);
    render(res);
    drawProfile();
    toast('사진을 바꿨어요');
  } catch (_) {
    toast('사진을 읽지 못했어요', true);
  }
});
// keepRatio: true면 비율 그대로 긴 변을 size로, 아니면 가운데를 정사각형으로 자르기
function shrinkImage(file, size, keepRatio = false) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      if (keepRatio) {
        const k = Math.min(1, size / Math.max(img.width, img.height));
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      } else {
        c.width = c.height = size;
        const s = Math.min(img.width, img.height);
        c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      }
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
