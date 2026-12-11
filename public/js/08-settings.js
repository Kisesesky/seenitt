// ── 친구 초대 상자 ──
let newLook = { shape: 'star', color: 'purple' };
let newApp = null; // 고른 AI 앱 키 (직접 입력이면 null)

function drawAppGrid() {
  const joined = new Set(activeGuests().map(g => appOf(g.id)).filter(Boolean));
  $('app-grid').innerHTML = APPS.map(a => `
    <button type="button" class="app-tile ${newApp === a.key ? 'on' : ''} ${joined.has(a.key) ? 'joined' : ''}" data-app="${a.key}"
      title="${joined.has(a.key) ? '이미 방에 있어요' : a.name + ' 초대하기'}">
      <img src="/apps/${a.key}.png" alt=""><span>${esc(a.name)}</span>${joined.has(a.key) ? '<small>참여 중</small>' : ''}
    </button>`).join('')
    + `<button type="button" class="app-tile ${newApp === null && $('invite-name').value ? 'on' : ''}" data-app="">
      <span class="custom">+</span><span>직접 입력</span></button>`;
}
function closeInvite() { if ($('invite-modal').hidden) return; $('invite-modal').hidden = true; restoreDialogFocus(); }
$('invite-close').addEventListener('click', closeInvite);
$('invite-modal').addEventListener('mousedown', e => { if (e.target.id === 'invite-modal') closeInvite(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeInvite(); });
$('invite-toggle').addEventListener('click', () => {
  saveDialogFocus();
  newLook = guestLook(room.guests.filter(g => !g.revoked).length); // 추천 캐릭터에서 시작
  newApp = null;
  $('invite-name').value = '';
  $('invite-err').textContent = '';
  drawAppGrid();
  updatePreview();
  $('invite-modal').hidden = false;
  focusDialogStart($('invite-box'));
});

let publicKey = '';
function renderPublic() {
  const pub = room.public;
  const onMac = room.viewer === 'mac';
  const key = JSON.stringify([pub, onMac]);
  if (key === publicKey) return;
  publicKey = key;
  const label = { off: '꺼짐', starting: '켜는 중…', on: pub.fixed ? '켜짐 · 고정 주소' : '켜짐', error: '오류', approval: '허용 필요' }[pub.status];
  const toggleBtn = !onMac || pub.mode === 'manual' ? ''
    : pub.status === 'off' || pub.status === 'error'
      ? '<button type="button" class="ghost small" data-public="1">켜기</button>'
      : '<button type="button" class="ghost small" data-public="0">끄기</button>';
  $('public-row').innerHTML = `<span>외부 공개 · <b>${label}</b></span>`
    + toggleBtn
    + (!onMac && pub.status !== 'on' ? '<div class="muted" style="width:100%">외부 공개 켜기·끄기는 맥에서 할 수 있어요. 맥에서 켜 두면 휴대폰에서도 바로 초대 링크를 복사할 수 있어요.</div>' : '')
    + (pub.error ? `<div class="err" style="width:100%">${esc(pub.error)}</div>` : '')
    + (pub.actionUrl ? `<a class="mono" style="width:100%" href="${esc(pub.actionUrl)}" target="_blank" rel="noopener">${esc(pub.actionUrl)}</a>` : '')
    + (pub.status === 'on' && pub.url ? `<div class="muted mono" style="width:100%">${esc(pub.url)}</div>` : '')
    + (pub.status === 'on' && !pub.fixed ? '<div class="muted" style="width:100%">단톡방을 다시 켜면 주소가 바뀌어서 초대 문구를 다시 보내야 해요.</div>' : '');
}

// 새로 초대할 친구가 어떤 캐릭터가 될지 미리 보여 준다.
function updatePreview() {
  if (!room) return;
  const name = $('invite-name').value.trim() || '새 친구';
  $('invite-preview').innerHTML = `<span class="char">${charSvg(newLook)}</span><b style="color:${COLORS[newLook.color]}">${esc(name)}</b>`
    + (newApp ? `<img class="app-icon" src="/apps/${newApp}.png" alt="" style="width:20px;height:20px">` : '');
  $('invite-picker').innerHTML = pickerHtml(newLook, 'new');
}
$('invite-name').addEventListener('input', updatePreview);

$('invite-form').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('invite-name').value.trim();
  if (!name) return;
  const data = await postJson(`/api/rooms/${ROOM}/invites`, { name, look: newLook, app: newApp });
  if (data.error) { $('invite-err').textContent = data.error; return; }
  $('invite-err').textContent = '';
  $('invite-name').value = '';
  closeInvite();
  friendsKey = '';
  render(data);
  const added = data.guests[data.guests.length - 1];
  if (added && added.invite) {
    try { await navigator.clipboard.writeText(added.invite); toast(`${josa(added.name, '을', '를')} 초대했어요. 초대 문구를 복사했으니 ${added.name}에게 보내 주세요`); }
    catch (_) { toast(`${josa(added.name, '을', '를')} 초대했어요. ⋯ 메뉴에서 초대 문구를 복사해 주세요`); }
  } else if (added) {
    toast(`${josa(added.name, '을', '를')} 초대했어요. 외부 공개를 켜면 초대 문구를 복사할 수 있어요`);
  }
});

// ── 위쪽 설정 줄 ──
let toolbarKey = '';
function renderToolbar() {
  const d = room.debate;
  document.querySelectorAll('#mode button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === room.mode);
    b.disabled = d.active;
  });
  // 위쪽 표시: 토론 모드일 때만 작은 표시, 토론이 진행 중이면 진행 줄 + 정지 버튼
  const nm = id => (room.agents.find(a => a.id === id) || {}).name || '';
  $('mode-chip').hidden = room.mode === 'call' || d.active;
  $('mode-chip').textContent = room.mode === 'lead'
    ? `팀장 모드 · ${nm(room.lead)}${room.leading ? ' · 일 나누는 중' : ''}`
    : `토론 모드 · 진행자 ${nm(d.moderator)}`;
  $('debate-bar').hidden = !d.active;
  if (d.active) {
    $('debate-bar').innerHTML = `<span class="live">토론 중 ${d.turn}/${d.max}턴</span>`
      + (d.stopping ? '<span class="muted">멈추는 중…</span>' : '<button type="button" class="stop" id="stop">정지</button>');
  }
  $('input').placeholder = d.active
    ? '토론 중이에요. 보내는 말은 다음 차례 AI가 읽어요.'
    : room.mode === 'debate'
      ? '토론 주제 입력'
      : room.mode === 'lead'
        ? `팀장 ${nm(room.lead)}에게 맡길 일 입력`
      : '메시지 입력';
  const day = new Date().toLocaleDateString('sv-SE'); // 내 맥 시간 기준 YYYY-MM-DD
  const today = room.agents.reduce((s, a) => s + (a.usage.day === day ? a.usage.today || 0 : 0), 0);
  const total = room.agents.reduce((s, a) => s + a.usage.tokens, 0);
  $('usage').innerHTML = `<div style="display:grid;gap:12px">${room.agents.map(a => `<div><b style="font-size:13px">${esc(a.name)}</b><div style="display:grid;gap:8px;margin-top:4px">${limitFull(a.id)}</div></div>`).join('')}</div>
    <div class="muted" style="font-size:12px;margin-top:8px">각 서비스 계정의 사용 한도예요. 클로드는 답할 때 함께 오는 정보로, GPT는 Codex가 내 맥에 남긴 기록으로 읽어요. 제미나이는 한도에 걸렸을 때만 알 수 있어요.</div>`;

  const key = JSON.stringify([room.mode, room.lead, d, limitsData && limitsData.checkedAt]);
  if (key === toolbarKey) return;
  toolbarKey = key;

  if (room.mode === 'lead') {
    const lo = room.agents.map(a => `<option value="${a.id}" ${a.id === room.lead ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
    $('debate-opts').innerHTML = `<div class="debate-opts-box">
      <label>팀장 <select id="lead-agent">${lo}</select><small>요청을 먼저 읽고, 다른 AI에게 @이름으로 일을 맡긴 뒤 답이 모이면 정리해요. 혼자 하는 게 빠르면 바로 답해요.</small></label>
      <small class="muted">초대한 AI에게 맡긴 일은 그 AI가 방을 확인할 때 읽어요. 진행 상황은 방 노트 › 작업에서 볼 수 있어요.</small>
    </div>`;
    return;
  }
  if (room.mode !== 'debate') { $('debate-opts').innerHTML = ''; return; }
  if (d.active) {
    $('debate-opts').innerHTML = '<div class="debate-opts-box">토론이 진행 중이라 지금은 바꿀 수 없어요.</div>';
    return;
  }
  const opts = room.agents.map(a => `<option value="${a.id}" ${a.id === d.moderator ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const turns = [4, 6, 10, 16].map(n => `<option ${n === d.maxTurns ? 'selected' : ''}>${n}</option>`).join('');
  $('debate-opts').innerHTML = `<div class="debate-opts-box">
    <label>진행자 <select id="moderator">${opts}</select><small>토론이 끝나면 의견을 정리하고 결론을 내는 AI예요. 순서의 맨 끝에 말해요.</small></label>
    <label>최대 <select id="max-turns">${turns}</select>턴<small>AI들이 몇 번 주고받을지예요. 길수록 사용량이 늘어요.</small></label>
  </div>`;
}

async function saveSettings(body) { render(await postJson(`/api/rooms/${ROOM}/settings`, body)); }
$('mode').addEventListener('click', e => {
  const b = e.target.closest('button[data-mode]');
  if (b && !b.disabled) saveSettings({ mode: b.dataset.mode });
});
$('settings-box').addEventListener('change', e => {
  if (e.target.id === 'moderator') saveSettings({ moderator: e.target.value });
  if (e.target.id === 'lead-agent') saveSettings({ lead: e.target.value });
  if (e.target.id === 'max-turns') saveSettings({ maxTurns: Number(e.target.value) });
});
$('debate-bar').addEventListener('click', async e => {
  if (e.target.id !== 'stop') return;
  e.target.disabled = true;
  render(await postJson(`/api/rooms/${ROOM}/stop`));
});

// ── 휴대폰 패널 (맥에서만 보임) ──
let phoneKey = '';
function renderPhone() {
  const p = room.phone, n = room.notify;
  const key = JSON.stringify([p, n]);
  if (key === phoneKey) return;
  phoneKey = key;
  $('phone-row').innerHTML = `<span>휴대폰 접속 · <b>${p.on ? '켜짐' : '꺼짐'}</b></span>`
    + `<button type="button" class="ghost small" data-phone="${p.on ? 0 : 1}">${p.on ? '끄기' : '켜기'}</button>`
    + (p.on ? `<span>PIN <span class="pin">${esc(p.pin)}</span></span>
        <button type="button" class="ghost small" data-regen="1">PIN 새로 만들기</button>
        <span class="muted">로그인된 휴대폰 ${p.devices}대</span>` : '');
  $('phone-detail').innerHTML = !p.on ? ''
    : p.urls.length
      ? '<div>휴대폰 브라우저에서 이 주소를 열고 PIN을 입력하세요:</div>'
        + p.urls.map(u => `<div class="mono">${esc(u)}</div>`).join('')
        + '<div class="muted">휴대폰과 맥 모두 Tailscale에 같은 계정으로 로그인돼 있어야 해요. 열린 뒤 “홈 화면에 추가”를 누르면 앱처럼 쓸 수 있어요.</div>'
      : '<div class="muted">Tailscale 주소를 찾지 못했어요. 맥에 Tailscale을 깔고 로그인한 뒤 단톡방을 다시 켜 주세요.</div>';
  $('notify-row').innerHTML = `<span>휴대폰 알림 (ntfy) · <b>${n.on ? '켜짐' : '꺼짐'}</b></span>`
    + `<button type="button" class="ghost small" data-notify="${n.on ? 0 : 1}">${n.on ? '끄기' : '켜기'}</button>`
    + (n.on ? '<button type="button" class="ghost small" data-notify-test="1">테스트 알림</button>' : '');
  $('notify-detail').innerHTML = n.on
    ? `휴대폰에 ntfy 앱을 깔고 + 버튼 → 아래 주제를 구독하세요.<div class="mono">${esc(n.topic)}</div>`
    : 'AI가 답하거나 토론이 끝났을 때 휴대폰으로 알림을 받을 수 있어요.';
}
// 설정 창 (room: 이 방 전용 단독 모드, 그 외: 앱 공용 설정 모드)
function openSettings(cat) {
  document.body.classList.remove('rooms-open', 'friends-open', 'notes-open', 'thread-open');
  if ($('scrim')) $('scrim').hidden = true;
  const isRoom = cat === 'room';
  const box = $('settings-box');
  if (box) {
    box.dataset.scope = isRoom ? 'room' : 'app';
    box.setAttribute('aria-label', isRoom ? '방 설정' : '설정');
  }
  if (typeof setCat === 'function') setCat(isRoom ? 'room' : (typeof cat === 'string' && cat ? cat : 'account'));
  saveDialogFocus();
  $('settings-modal').hidden = false;
  focusDialogStart($('settings-box'));
}
function closeSettings() { if ($('settings-modal').hidden) return; $('settings-modal').hidden = true; restoreDialogFocus(); }
$('settings-btn').addEventListener('click', () => openSettings('room'));
$('mode-chip').addEventListener('click', () => openSettings('room'));
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-open-settings]');
  if (btn) openSettings(btn.dataset.openSettings || 'account');
});
$('settings-close').addEventListener('click', closeSettings);
$('settings-modal').addEventListener('mousedown', e => { if (e.target.id === 'settings-modal') closeSettings(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSettings(); });
$('phone-panel').addEventListener('click', async e => {
  const t = e.target.dataset;
  if (t.phone) await postJson('/api/phone', { on: t.phone === '1' });
  if (t.regen) await postJson('/api/phone', { regenerate: true });
  if (t.notify) await postJson('/api/notify', { on: t.notify === '1' });
  if (t.notifyTest) { e.target.textContent = '보냈어요'; await postJson('/api/notify', { test: true }); }
  refresh();
});
