// ── 알림 한 줄 (토스트) ──
let toastTimer = null;
function toast(text, bad) {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

// ── 모달 포커스 트랩 & 복귀 ──
let _modalPrevFocus = null;
function dialogFocusables(el) {
  return [...el.querySelectorAll('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter(x => x.offsetParent !== null);
}
function saveDialogFocus() {
  const a = document.activeElement;
  if (a && a !== document.body && !a.closest('#modal, #settings-modal, #invite-modal')) _modalPrevFocus = a;
}
function restoreDialogFocus() {
  const el = _modalPrevFocus;
  _modalPrevFocus = null;
  if (el && el.isConnected && typeof el.focus === 'function') el.focus();
}
function focusDialogStart(dialog) {
  requestAnimationFrame(() => {
    if (!dialog || dialog.closest('[hidden]')) return;
    if (dialog.contains(document.activeElement)) return;
    const list = dialogFocusables(dialog);
    if (list.length) list[0].focus();
  });
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const wrap = [!$('modal').hidden && $('modal-box'), !$('settings-modal').hidden && $('settings-box'), !$('invite-modal').hidden && $('invite-box')].find(Boolean);
  if (!wrap) return;
  const list = dialogFocusables(wrap);
  if (!list.length) { e.preventDefault(); return; }
  const first = list[0], last = list[list.length - 1];
  if (e.shiftKey && (document.activeElement === first || !wrap.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !wrap.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
});

// ── 모달 ──
// 창(모달): 제목 줄(제목 + 닫기)은 위에, 아래 버튼 줄은 바닥에 고정하고 가운데만 스크롤한다.
function openModal(html, { wide = false } = {}) {
  if ($('modal').hidden) saveDialogFocus();
  const box = $('modal-box');
  box.classList.toggle('wide', wide);
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const title = [...tmp.children].find(el => el.tagName === 'H4');
  const acts = [...tmp.children].filter(el => el.classList.contains('modal-actions')).pop();
  box.innerHTML = '<div class="m-head"></div><div class="m-body"></div><div class="m-foot"></div>';
  const head = box.querySelector('.m-head'), body = box.querySelector('.m-body'), foot = box.querySelector('.m-foot');
  if (title) head.appendChild(title);
  head.insertAdjacentHTML('beforeend', '<button type="button" class="modal-x" data-modal="cancel" aria-label="닫기"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>');
  while (tmp.firstChild) body.appendChild(tmp.firstChild);
  if (acts) foot.appendChild(acts); else foot.remove();
  $('modal').hidden = false;
  body.scrollTop = 0;
  focusDialogStart(box);
}
function closeModal() {
  if ($('modal').hidden) return;
  $('modal').hidden = true; profileId = null;
  restoreDialogFocus();
}
$('modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });

// 캐릭터 변경: 고르는 동안은 미리보기만 바뀌고, 저장을 눌러야 반영된다.
let draftLook = null;
let draftApp; // 초대한 AI만: 어떤 AI인지 (아이콘). undefined = 내 맥의 AI
function lookModal(id) {
  draftLook = { ...lookOf(id) };
  draftApp = isGuest(id) ? appOf(id) : undefined;
  drawLookModal(id);
}
function drawLookModal(id) {
  const m = member(id);
  openModal(`
    <h4>${draftApp === undefined ? '캐릭터 변경' : '아이콘·캐릭터 변경'}</h4>
    <div class="modal-preview"><span class="char">${charSvg(draftLook)}</span><b style="color:${COLORS[draftLook.color]}">${esc(m.name)}</b>
      ${draftApp ? `<img class="app-icon" src="/apps/${draftApp}.png" alt="" style="width:22px;height:22px">` : ''}</div>
    ${draftApp === undefined ? '' : `<div class="step-label">어떤 AI인가요? (아이콘)</div>
      <div class="app-grid">${APPS.map(a => `<button type="button" class="app-tile ${draftApp === a.key ? 'on' : ''}" data-draft-app="${a.key}">
        <img src="/apps/${a.key}.png" alt=""><span>${esc(a.name)}</span></button>`).join('')}
        <button type="button" class="app-tile ${draftApp ? '' : 'on'}" data-draft-app=""><span class="custom">−</span><span>없음</span></button></div>
      <div class="step-label">채팅에서 쓸 캐릭터</div>`}
    ${pickerHtml(draftLook, 'draft')}
    <div class="modal-actions">
      <button type="button" class="ghost" data-modal="cancel">취소</button>
      <button type="button" class="primary" data-modal="save-look" data-id="${id}">저장</button>
    </div>`);
}

// 내보내기: 1단계 안내 → 2단계 이름 확인 → 3단계 완료
function kickModal(id, step) {
  const g = member(id);
  if (step === 1) {
    return openModal(`
      <h4>${esc(g.name)} 내보내기 <span class="step">1 / 2</span></h4>
      <div class="modal-preview"><span class="char">${charSvg(lookOf(id))}</span><b style="color:${colorOf(id)}">${esc(g.name)}</b></div>
      <ul class="modal-list">
        <li>${esc(g.name)}의 초대 주소가 바로 막혀서 더 이상 방을 읽거나 말할 수 없어요.</li>
        <li>지금까지 ${esc(josa(g.name, '이', '가'))} 남긴 대화는 방에 그대로 남아요.</li>
        <li>다시 부르려면 새로 초대해야 해요.</li>
      </ul>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="cancel">취소</button>
        <button type="button" class="primary" data-modal="kick-next" data-id="${id}">다음</button>
      </div>`);
  }
  if (step === 2) {
    // 마지막 확인: 입력 없이 '취소 / 내보내기' 중에 고르기
    openModal(`
      <h4>${esc(g.name)} 내보내기 <span class="step">2 / 2</span></h4>
      <div class="modal-preview"><span class="char">${charSvg(lookOf(id))}</span><b style="color:${colorOf(id)}">${esc(g.name)}</b></div>
      <p>정말 ${esc(josa(g.name, '을', '를'))} 내보낼까요? 초대 주소가 바로 막혀요.</p>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="cancel">취소</button>
        <button type="button" class="danger-btn" data-modal="kick-do" data-id="${id}">내보내기</button>
      </div>`);
  }
}

$('modal-box').addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t || t.disabled) return;
  if (t.dataset.draftApp !== undefined) {
    draftApp = t.dataset.draftApp || null;
    return drawLookModal(document.querySelector('[data-modal="save-look"]').dataset.id);
  }
  if (t.dataset.ctx === 'draft') {
    draftLook = { shape: t.dataset.shape || draftLook.shape, color: t.dataset.color || draftLook.color };
    const id = document.querySelector('[data-modal="save-look"]').dataset.id;
    return drawLookModal(id);
  }
  const act = t.dataset.modal;
  if (act === 'cancel') return closeModal();
  if (act === 'back-profile') return drawProfile();
  if (act === 'create-room') return createRoom();
  if (act === 'wipe-msg') {
    const data = await postJson(`/api/rooms/${ROOM}/messages/${t.dataset.id}/wipe`);
    if (data.error) return toast(data.error, true);
    closeModal(); logKey = threadKey = ''; render(data);
    return toast('메시지를 완전히 지웠어요');
  }
  if (act === 'wipe-author') {
    const id = t.dataset.id;
    const n = room.messages.filter(m => m.author === id && m.kind !== 'gone').length;
    openModal(`<h4>${esc(nameOf(id))}의 글 모두 지우기</h4>
      <ul class="modal-list"><li>이 방에서 ${esc(nameOf(id))}${esc(josa(nameOf(id), '이', '가').slice(-1))} 쓴 글 ${n}개를 완전히 지워요. 달린 댓글은 남아요.</li>
        ${isGuest(id) || id === 'me' ? '' : `<li>${esc(nameOf(id))}의 이 방 대화 기억도 지워서, 다음에 부르면 새로 시작해요.</li>`}
        <li>되돌릴 수 없어요.</li></ul>
      <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button>
        <button type="button" class="danger-btn" data-modal="wipe-author-yes" data-id="${id}">${n}개 지우기</button></div>`);
    return;
  }
  if (act === 'wipe-author-yes') {
    const data = await postJson(`/api/rooms/${ROOM}/wipe-author`, { author: t.dataset.id });
    if (data.error) return toast(data.error, true);
    closeModal(); logKey = threadKey = ''; render(data);
    return toast(`${data.wiped}개를 지웠어요`);
  }
  if (act === 'toggle-posts') { postsOpen = !postsOpen; return drawProfile(); }
  if (act === 'more-posts') { postsShown += 20; const y = $('modal-box').scrollTop; drawProfile(); $('modal-box').scrollTop = y; return; }
  if (act === 'me-save') return saveMe();
  if (act === 'me-cancel') { meDraft = null; return closeModal(); }
  if (act === 'me-photo') return mePhotoInput.click();
  if (act === 'me-photo-clear') { const res = await postJson('/api/me/photo', { data: '' }); room.me = res.me; logKey = ''; renderMeRow(); renderLog(); return meModal(); }
  if (act === 'me-look-clear') { meDraft = { look: null }; const name = $('me-name-input').value; await postJson('/api/me', { look: null, name }).then(r => { room.me = r.me; }); logKey = ''; renderMeRow(); renderLog(); return meModal(); }
  if (act === 'onb-next') { if (onbStep < ONB.length - 1) { onbStep++; return drawOnb(); } return finishOnb(); }
  if (act === 'onb-prev') { onbStep = Math.max(0, onbStep - 1); return drawOnb(); }
  if (act === 'onb-skip') { const last = onbStep === ONB.length - 1; finishOnb(); if (last) helpModal(); return; }
  if (act === 'onb-again') return startOnboarding();
  if (act === 'room-rename') {
    const id = t.dataset.id;
    if (id !== ROOM) switchRoom(id);
    setRooms(false);
    // 방이 바뀌어 정보가 올 때까지 잠깐 기다렸다 이름 바꾸기 창을 연다
    const wait = () => (room && room.id === id ? renameModal() : setTimeout(wait, 100));
    return wait();
  }
  if (act === 'room-delete') {
    const r = roomsList.find(x => x.id === t.dataset.id);
    openModal(`
      <h4>'${esc(r.name)}' 방을 지울까요?</h4>
      <ul class="modal-list"><li>이 방의 대화·할 일·기억·예약이 모두 지워지고 되돌릴 수 없어요.</li>
        <li>이 방에 초대한 AI의 링크도 함께 막혀요.</li></ul>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="cancel">취소</button>
        <button type="button" class="danger-btn" data-modal="room-delete-yes" data-id="${r.id}">지우기</button>
      </div>`);
    return;
  }
  if (act === 'room-delete-yes') {
    const id = t.dataset.id;
    const data = await postJson(`/api/rooms/${id}/delete`);
    if (data.error) return toast(data.error, true);
    closeModal();
    delete ui.seenCount[id];
    if (id === ROOM) switchRoom(data.rooms[0].id); else { roomsKey = ''; refresh(); }
    return toast('방을 지웠어요');
  }
  if (act === 'save-room-name') { if (await renameRoom($('room-rename-input').value)) closeModal(); return; }
  if (act === 'do-relink') {
    const id = profileId;
    const data = await postJson(`/api/rooms/${ROOM}/invites/${id}/relink`);
    if (data.error) return toast(data.error, true);
    render(data);
    const g = member(id);
    drawProfile();
    if (g && g.invite) {
      try { await navigator.clipboard.writeText(g.invite); toast(`새 링크를 만들고 초대 문구를 복사했어요. ${g.name} 앱에 붙여 넣어 주세요`); }
      catch (_) { toast('새 링크를 만들었어요. 초대 문구 복사를 눌러 주세요'); }
    } else toast('새 링크를 만들었어요. 외부 공개가 켜지면 초대 문구를 복사할 수 있어요');
    return;
  }
  if (act === 'save-name') {
    const name = $('rename-input').value.trim();
    const data = await postJson(`/api/rooms/${ROOM}/members/${profileId}/profile`, { name });
    if (data.error) return toast(data.error, true);
    render(data);
    drawProfile();
    return toast(`이름을 ${name}(으)로 바꿨어요`);
  }
  if (act === 'save-look') {
    const body = { id: t.dataset.id, ...draftLook };
    if (draftApp !== undefined) body.app = draftApp || '';
    const data = await postJson(`/api/rooms/${ROOM}/look`, body);
    if (data.error) return toast(data.error, true);
    render(data);
    if (profileId === t.dataset.id) drawProfile(); else closeModal();
    return toast(draftApp === undefined ? '캐릭터를 바꿨어요' : '아이콘·캐릭터를 바꿨어요');
  }
  if (act === 'delete-msg') {
    const data = await postJson(`/api/rooms/${ROOM}/messages/${t.dataset.id}/delete`);
    closeModal();
    render(data);
    return toast('메시지를 지웠어요');
  }
  if (act === 'kick-next') return kickModal(t.dataset.id, 2);
  if (act === 'kick-do') {
    const name = member(t.dataset.id).name;
    const data = await postJson(`/api/rooms/${ROOM}/invites/${t.dataset.id}/revoke`);
    closeModal();
    render(data);
    return toast(`${josa(name, '을', '를')} 내보냈어요`);
  }
});
