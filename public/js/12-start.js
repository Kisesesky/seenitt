// ── 뒤로가기: 열린 창부터 닫고, 방에서는 홈으로. 홈에서 한 번 더 누르면 그때 나가요 ──
function closeTop() {
  if (!$('modal').hidden) { closeModal(); return true; }
  if (!$('settings-modal').hidden) { closeSettings(); return true; }
  if (!$('invite-modal').hidden) { closeInvite(); return true; }
  if (!$('pins-pop').hidden) { $('pins-pop').hidden = true; return true; }
  if (!$('plus-menu').hidden) { $('plus-menu').hidden = true; return true; }
  const b = document.body.classList;
  if (b.contains('rooms-open')) { setRooms(false); return true; }
  if (b.contains('friends-open')) { b.remove('friends-open'); return true; }
  if (threadId) { threadId = null; renderThread(); return true; }
  if (b.contains('notes-open')) { toggleNotes(false); return true; }
  if (docsOn && !$('doc-page').hidden) { showDocPage(false); return true; }
  if (!homeOn && !docsOn && view !== 'chat') { setView('chat'); return true; }
  return false;
}
history.replaceState({ seenit: 'base' }, '', location.hash || '#');
history.pushState({ seenit: 'guard' }, '', location.hash || '#');
window.addEventListener('popstate', () => {
  if (closeTop()) return history.pushState({ seenit: 'guard' }, '', location.hash || '#');
  if (!homeOn) { setHome(true); return history.pushState({ seenit: 'guard' }, '', '#home'); }
  // 홈: 여기서 한 번 더 뒤로 가면 브라우저 기본 동작(나가기)
});

// ── 화면 알림: 누가 나를(@나·@모두) 부르면 이 기기에 알림 ──
let swReg = null;
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').then(r => { swReg = r; }).catch(() => {});
}
function notifyState() {
  if (!('Notification' in window)) return 'unsupported';
  if (!window.isSecureContext) return 'insecure';
  return Notification.permission; // default | granted | denied
}
function drawWebNotify() {
  const st = notifyState();
  const label = { granted: '켜짐', denied: '막혀 있음 (브라우저 설정에서 허용해 주세요)', default: '꺼짐', unsupported: '이 브라우저는 지원하지 않아요', insecure: '이 주소(http)에서는 쓸 수 없어요 — 휴대폰은 아래 폰 알림(ntfy)을 써 주세요' }[st];
  $('web-notify').innerHTML = `<span><i class="dot ${st === 'granted' ? '' : 'down'}"></i> 이 기기 화면 알림: ${esc(label)}</span>
    ${st === 'default' ? '<button type="button" class="ghost small" id="web-notify-on">켜기</button>' : ''}
    ${st === 'granted' ? '<button type="button" class="ghost small" id="web-notify-test">시험 알림</button>' : ''}`;
}
function showNotice(title, body, tag) {
  if (notifyState() !== 'granted') return false;
  const opt = { body, tag, icon: '/icon-192.png', badge: '/icon-192.png' };
  try { if (swReg) swReg.showNotification(title, opt); else new Notification(title, opt); return true; } catch (_) { return false; }
}
document.addEventListener('click', async e => {
  if (e.target.id === 'web-notify-on') { await Notification.requestPermission(); drawWebNotify(); }
  if (e.target.id === 'web-notify-test') showNotice('SeenIt', '알림이 잘 와요!', 'test');
});
// 새 부름이 오면: 다른 방이거나 창을 안 보고 있으면 알림, 보고 있으면 화면 아래 안내
function checkMention(lm) {
  if (!lm || !lm.at) return;
  if (!ui.lastMentionAt) { ui.lastMentionAt = lm.at; saveUi(); return; } // 처음 열었을 때 옛 부름은 무시
  if (lm.at <= ui.lastMentionAt) return;
  ui.lastMentionAt = lm.at; saveUi();
  const here = !homeOn && lm.room === ROOM && !document.hidden;
  const title = `${lm.who}이(가) 나를 불렀어요${roomsList.length > 1 ? ` · ${lm.roomName}` : ''}`;
  if (!here) showNotice(title, lm.text, 'mention-' + lm.id);
  if (!document.hidden) toast(title);
}

// 처음 화면: 주소가 #home이거나, 마지막에 홈을 보고 있었거나, 처음 왔으면 홈
if (location.hash === '#docs' || (!location.hash.replace('#', '') && ui.view === 'docs')) {
  docsOn = true;
  document.body.classList.add('docs');
  $('docs').hidden = false;
} else if (location.hash === '#home' || (!/room=/.test(location.hash) && (ui.view === 'home' || !ui.view))) {
  homeOn = true;
  document.body.classList.add('home');
  $('home').hidden = false;
}
checkAgents().then(refresh);
setInterval(refresh, 1500);
setInterval(checkAgents, 60000);
