// 방 목록·메뉴·설정·입력 +/@ 보조 UI (11-docs.js에서 분리)
$('rooms').addEventListener('click', e => {
  const more = e.target.closest('[data-room-more]');
  if (more) {
    e.stopPropagation();
    if (typeof openRoomContextMenu === 'function') return openRoomContextMenu(more.dataset.roomMore, null, more);
    return roomMenu(more.dataset.roomMore);
  }
  const r = e.target.closest('[data-room]');
  if (r) { switchRoom(r.dataset.room); setRooms(false); }
});
$('rooms').addEventListener('keydown', e => {
  const r = e.target.closest('[data-room]');
  if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); switchRoom(r.dataset.room); }
});
function newRoomModal() {
  openModal(`
    <h4>새 방 만들기</h4>
    <input id="new-room-input" placeholder="예: 면접 준비, 엑셀 작업" maxlength="30">
    <ul class="modal-list"><li>클로드·GPT·안티그래비티는 새 방에도 바로 들어와 있어요. 대화 기억은 방마다 따로예요.</li>
      <li>초대한 AI는 방마다 따로 초대해요.</li></ul>
    <div class="modal-actions">
      <button type="button" class="ghost" data-modal="cancel">취소</button>
      <button type="button" class="primary" data-modal="create-room">만들기</button>
    </div>`);
  const input = $('new-room-input');
  input.focus();
  input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) document.querySelector('[data-modal="create-room"]').click(); });
}
async function createRoom() {
  const name = $('new-room-input').value.trim();
  if (!name) { toast('방 이름을 적어 주세요', true); return; }
  const data = await postJson('/api/rooms', { name });
  if (data.error) return toast(data.error, true);
  closeModal();
  setRooms(false);
  switchRoom(data.id);
  toast(`'${name}' 방을 만들었어요`);
}
function roomMenu(id) {
  const r = roomsList.find(x => x.id === id);
  if (!r) return;
  const only = roomsList.length <= 1;
  openModal(`
    <h4>${esc(r.name)}</h4>
    <div class="profile-actions">
      <button type="button" data-modal="room-rename" data-id="${id}">이름 바꾸기</button>
      <button type="button" class="danger" data-modal="room-delete" data-id="${id}" ${only ? 'disabled' : ''}>방 지우기 ${only ? '<small>방이 하나뿐이라 지울 수 없어요</small>' : ''}</button>
    </div>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">닫기</button></div>`);
}
$('room-add').addEventListener('click', newRoomModal);
$('wipe-all-form').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('wipe-all-name').value.trim() !== room.name) return toast(`방 이름 '${room.name}'을(를) 그대로 적어 주세요`, true);
  const data = await postJson(`/api/rooms/${ROOM}/wipe-all`, { confirm: room.name });
  if (data.error) return toast(data.error, true);
  $('wipe-all-name').value = '';
  closeSettings(); logKey = threadKey = ''; threadId = null; render(data);
  toast(`대화 ${data.wiped}개를 모두 지웠어요`);
});

// 설정: 왼쪽 메뉴를 누르면 오른쪽에 그 항목
function setCat(cat) {
  document.querySelectorAll('.set-nav [data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === cat));
  document.querySelectorAll('.set-cat').forEach(c => { c.hidden = c.dataset.cat !== cat; });
  if (cat === 'phone') drawWebNotify();
  if (cat === 'usage') loadLimits(true).then(() => { toolbarKey = ''; if (room) renderToolbar(); });
}
document.querySelector('.set-nav').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) setCat(b.dataset.cat); });
$('set-onb').addEventListener('click', () => { $('settings-modal').hidden = true; startOnboarding(); });
$('set-help').addEventListener('click', () => { $('settings-modal').hidden = true; helpModal(); });

// 방 목록 서랍 (좁은 화면)
function setRooms(open) {
  document.body.classList.toggle('rooms-open', open);
  $('scrim').hidden = !open;
}
$('rooms-toggle').addEventListener('click', () => setRooms(!document.body.classList.contains('rooms-open')));
$('scrim').addEventListener('click', () => setRooms(false));
$('rooms').addEventListener('click', () => setRooms(false));
window.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('rooms-open')) setRooms(false); });

// 방 이름 바꾸기
function renameModal() {
  openModal(`
    <h4>방 이름 바꾸기</h4>
    <input id="room-rename-input" value="${esc(room.name)}" maxlength="30">
    <div class="muted" style="font-size:12px">초대한 AI에게도 다음에 방을 확인할 때 알려 줘요.</div>
    <div class="modal-actions">
      <button type="button" class="ghost" data-modal="cancel">취소</button>
      <button type="button" class="primary" data-modal="save-room-name">저장</button>
    </div>`);
  const input = $('room-rename-input');
  input.focus(); input.select();
  input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) document.querySelector('[data-modal="save-room-name"]').click(); });
}
async function renameRoom(name) {
  name = name.trim();
  if (!name || name === room.name) return true;
  const data = await postJson(`/api/rooms/${ROOM}/rename`, { name });
  if (data.error) { toast(data.error, true); return false; }
  render(data);
  toast('방 이름을 바꿨어요');
  return true;
}
$('room-name').addEventListener('click', renameModal);
$('rename-form').addEventListener('submit', e => { e.preventDefault(); renameRoom($('rename-room').value); });

// 입력창의 + 메뉴 · @ 버튼
let plusFor = null; // 어느 입력창의 + 인지
const composers = {};
function openPlus(btn, which) {
  const menu = $('plus-menu');
  if (!menu.hidden && plusFor === which) { menu.hidden = true; return; }
  plusFor = which;
  menu.querySelector('[data-main-only]').hidden = which !== 'main';
  menu.hidden = false;
  const r = btn.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = (r.top - menu.offsetHeight - 8) + 'px';
}
$('plus-btn').addEventListener('click', e => openPlus(e.currentTarget, 'main'));
$('thread-plus-btn').addEventListener('click', e => openPlus(e.currentTarget, 'thread'));
document.addEventListener('mousedown', e => {
  if (!$('plus-menu').hidden && !e.target.closest('#plus-menu, #plus-btn, #thread-plus-btn')) $('plus-menu').hidden = true;
});
function startMention(which) {
  const input = which === 'thread' ? $('thread-input') : $('input');
  const v = input.value;
  input.value = v + (v && !/\s$/.test(v) ? ' @' : '@');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new Event('input'));
}
$('at-btn').addEventListener('click', () => startMention('main'));
$('thread-at-btn').addEventListener('click', () => startMention('thread'));
$('plus-menu').addEventListener('click', e => {
  const b = e.target.closest('button[data-plus]');
  if (!b) return;
  $('plus-menu').hidden = true;
  const act = b.dataset.plus;
  if (act === 'photo') return $(plusFor === 'thread' ? 'thread-attach-input' : 'attach-input').click();
  if (act === 'mention') return startMention(plusFor);
  if (act === 'summary') {
    document.querySelector('#notes-tabs button[data-tab="todos"]').click();
    toggleNotes(true);
    $('summary-agent').focus();
  }
});
$('friends-toggle').addEventListener('click', () => {
  if (isMobile()) { // 휴대폰: 친구 목록을 전체 화면으로 열기
    document.body.classList.remove('notes-open');
    document.body.classList.add('friends-open');
    return;
  }
  document.body.classList.toggle('friends-hidden');
  syncFriendsToggle();
  saveUi();
});
$('friends-close').addEventListener('click', () => document.body.classList.remove('friends-open'));
$('font-size').addEventListener('click', e => {
  const b = e.target.closest('button[data-fs]');
  if (!b) return;
  ui.fontSize = Number(b.dataset.fs);
  applyFontSize();
  saveUi();
});
applyFontSize();
applyTheme();
syncFriendsToggle();

