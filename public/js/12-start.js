// ── 뒤로가기: 열린 창부터 닫고, 방에서는 홈으로. 홈에서 한 번 더 누르면 그때 나가요 ──
function closeTop() {
  if (!$('menu').hidden) { closeMenu(); return true; }
  if (!$('modal').hidden) { closeModal(); return true; }
  if (!$('settings-modal').hidden) { closeSettings(); return true; }
  if (!$('invite-modal').hidden) { closeInvite(); return true; }
  if (!$('pins-pop').hidden) { $('pins-pop').hidden = true; return true; }
  if (!$('plus-menu').hidden) { $('plus-menu').hidden = true; return true; }
  const b = document.body.classList;
  if (b.contains('code-tree-open')) { b.remove('code-tree-open'); return true; }
  if (b.contains('rooms-open')) { setRooms(false); return true; }
  if (b.contains('friends-open')) { b.remove('friends-open'); return true; }
  if (threadId) { threadId = null; renderThread(); return true; }
  if (b.contains('notes-open')) { toggleNotes(false); return true; }
  if (docsOn && !$('doc-page').hidden) { showDocPage(false); return true; }
  if (!homeOn && !docsOn && !isOrgOn() && !codeOn && view !== 'chat') { setView('chat'); return true; }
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
  const here = !homeOn && !docsOn && !isOrgOn() && !codeOn && lm.room === ROOM && !document.hidden;
  const title = `${lm.who}이(가) 나를 불렀어요${roomsList.length > 1 ? ` · ${lm.roomName}` : ''}`;
  if (!here) showNotice(title, lm.text, 'mention-' + lm.id);
  if (!document.hidden) toast(title);
}

// 모바일 전역 하단 탭바 동기화
function syncMobNav() {
  const nav = $('mob-nav');
  if (!nav) return;
  const cur = codeOn ? 'code' : isOrgOn() ? 'org' : docsOn ? 'docs' : homeOn ? 'home' : 'chat';
  nav.querySelectorAll('[data-mnav]').forEach(b => {
    const on = b.dataset.mnav === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
  });
}
$('mob-nav').addEventListener('click', e => {
  const btn = e.target.closest('[data-mnav]');
  if (!btn) return;
  const t = btn.dataset.mnav;
  if (t === 'home') { setHome(true); setRooms(false); return; }
  if (t === 'docs') { openDocs(); return; }
  if (t === 'code') { openCode(); return; }
  if (t === 'org') { openOrg(true); return; }
  if (t === 'chat') {
    if (!homeOn && !docsOn && !isOrgOn() && !codeOn) { setRooms(true); return; }
    const target = ROOM || (roomsList[0] && roomsList[0].id) || 'general';
    switchRoom(target);
    setRooms(false);
  }
});

// 처음 화면: 주소 해시 또는 마지막 보던 탭 복원
const initHash = location.hash;
if (initHash === '#docs' || (!initHash.replace('#', '') && ui.view === 'docs')) {
  docsOn = true;
  document.body.classList.add('docs');
  $('docs').hidden = false;
} else if (initHash === '#org' || (!initHash.replace('#', '') && ui.view === 'org')) {
  setTimeout(() => { if (typeof openOrg === 'function') openOrg(true); }, 0);
} else if (initHash === '#code' || (!initHash.replace('#', '') && ui.view === 'code')) {
  setTimeout(() => { if (typeof openCode === 'function') openCode(); }, 0);
} else if (initHash === '#home' || (!/room=/.test(initHash) && (ui.view === 'home' || !ui.view))) {
  homeOn = true;
  document.body.classList.add('home');
  $('home').hidden = false;
}
syncMobNav();
loadHashDocs().then(() => { logKey = ""; });
let refreshTimer = null;
let sseOk = false;
let sseTimer = null;
function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  const ms = document.hidden ? 15000 : sseOk ? 15000 : 1500;
  refreshTimer = setTimeout(async () => {
    await refresh();
    scheduleRefresh();
  }, ms);
}
function connectEvents() {
  if (typeof EventSource === 'undefined') return;
  try {
    const es = new EventSource('/api/events');
    es.addEventListener('open', () => { sseOk = true; scheduleRefresh(); });
    es.addEventListener('tick', () => {
      if (document.hidden) return;
      if (sseTimer) return;
      sseTimer = setTimeout(async () => {
        sseTimer = null;
        await refresh();
        scheduleRefresh();
      }, 60);
    });
    es.addEventListener('error', () => {
      if (sseOk) { sseOk = false; scheduleRefresh(); }
    });
  } catch (_) {}
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
  scheduleRefresh();
});
checkAgents().then(() => refresh().then(() => { connectEvents(); scheduleRefresh(); }));
setInterval(checkAgents, 60000);

// ── 2단계 뼈대: 왼쪽 '나를 부른 글', 헤더 ⋯ 메뉴, 띠 하나로, 보기 탭 위치 ──
function syncCallsNav() {
  const inRoom = !homeOn && !docsOn && !isOrgOn() && !codeOn;
  const n = room && inRoom ? unreadCalls().length : 0;
  $('calls-row-n').textContent = n || '';
  $('rail-calls-n').hidden = !n; $('rail-calls-n').textContent = n;
  const on = inRoom && typeof view !== 'undefined' && view === 'mentions';
  $('calls-row').classList.toggle('active', on);
  $('rail-calls').classList.toggle('on', on);
  document.querySelectorAll('#rooms .room.active, #rail-rooms .rail-btn.on').forEach(el => el.classList.toggle('dim', on && inRoom));
}
function goCalls() {
  setRooms(false);
  closeCode();
  const id = ROOM || (roomsList[0] && roomsList[0].id);
  if (!id) return;
  if (homeOn || docsOn || id !== ROOM) switchRoom(id);
  setView('mentions');
  syncCallsNav();
}
$('calls-row').addEventListener('click', goCalls);
$('rail-calls').addEventListener('click', goCalls);
document.getElementById('view-tabs').addEventListener('click', () => setTimeout(syncCallsNav));

// 헤더 ⋯ 메뉴: 고정·방 노트·설정 (원래 버튼을 대신 누른다)
function syncHeadMenu() {
  $('hm-pins').textContent = $('pins-count').textContent;
  const work = !$('work-badge').hidden;
  $('hm-work').textContent = work ? $('work-badge').textContent : '';
  $('head-more-dot').hidden = !work;
}
$('head-more').addEventListener('click', e => {
  e.stopPropagation();
  syncHeadMenu();
  const r = $('head-more').getBoundingClientRect();
  Object.assign($('head-menu').style, { top: `${r.bottom + 4}px`, right: `${Math.max(8, innerWidth - r.right)}px` });
  $('head-menu').hidden = !$('head-menu').hidden;
});
$('head-menu').addEventListener('click', e => {
  const b = e.target.closest('[data-hm]');
  if (!b) return;
  $('head-menu').hidden = true;
  $(b.dataset.hm).click();
});
document.addEventListener('click', e => { if (!e.target.closest('#head-menu, #head-more')) $('head-menu').hidden = true; });
window.addEventListener('keydown', e => { if (e.key === 'Escape') $('head-menu').hidden = true; });
new MutationObserver(syncHeadMenu).observe($('work-badge'), { attributes: true, childList: true, characterData: true, subtree: true });

// 위쪽 띠(연결 끊김·고정·호출·안 읽은 글·토론): 하나만 보이고, 여럿이면 "알림 N"으로 접는다
let bannersOpen = false;
function syncBanners() {
  const bars = [...$('banners').children].filter(el => el.id !== 'banner-chip' && !el.hidden);
  const many = bars.length > 1;
  $('banners').classList.toggle('folded', many && !bannersOpen);
  bars.forEach((el, i) => el.classList.toggle('first', i === 0));
  const chip = $('banner-chip');
  if (chip.hidden !== !many) chip.hidden = !many; // 같은 값을 다시 넣으면 감시가 또 불려서 멈춤
  const label = bannersOpen ? '접기' : `알림 ${bars.length}`;
  if (chip.textContent !== label) chip.textContent = label;
}
$('banner-chip').addEventListener('click', () => { bannersOpen = !bannersOpen; syncBanners(); });
new MutationObserver(list => { if (list.some(r => r.target.id !== 'banner-chip')) syncBanners(); })
  .observe($('banners'), { attributes: true, attributeFilter: ['hidden'], subtree: true });
syncBanners();

// 보기 탭: 넓은 화면은 헤더 안 세그먼트, 휴대폰은 맨 아래 탭
const tabsHome = document.createComment('view-tabs');
$('view-tabs').before(tabsHome);
function placeTabs() {
  const tabs = $('view-tabs');
  if (isMobile()) { if (tabs.parentNode !== tabsHome.parentNode) tabsHome.after(tabs); }
  else if (tabs.parentNode.tagName !== 'HEADER') $('head-more').before(tabs);
}
placeTabs();
window.addEventListener('resize', placeTabs);

// ── 모바일 바텀시트 배경 탭·스와이프 닫기 & Esc 일관 닫기 ──
function closeSheets() {
  if (!$('menu').hidden) { closeMenu(); return; }
  if (threadId) { threadId = null; renderThread(); }
  if (document.body.classList.contains('notes-open')) toggleNotes(false);
}
$('sheet-scrim').addEventListener('click', closeSheets);
function bindSheetSwipe(panelId, onClose) {
  const panel = $(panelId);
  const head = panel && panel.querySelector('.side-head');
  if (!panel || !head) return;
  let startY = 0, startAt = 0, dy = 0, active = false;
  head.addEventListener('touchstart', e => {
    if (!isMobile() || e.touches.length !== 1) return;
    if (e.target.closest('button, a, input, select')) return;
    startY = e.touches[0].clientY; startAt = Date.now(); dy = 0; active = true;
    panel.style.transition = 'none';
  }, { passive: true });
  head.addEventListener('touchmove', e => {
    if (!active) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    if (dy > 0) panel.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  const finish = () => {
    if (!active) return;
    active = false;
    const fast = dy > 40 && Date.now() - startAt < 220;
    if (dy > 90 || fast) {
      panel.style.transition = ''; panel.style.transform = '';
      onClose();
    } else {
      panel.style.transition = 'transform .16s ease-out';
      panel.style.transform = '';
      setTimeout(() => { panel.style.transition = ''; }, 180);
    }
  };
  head.addEventListener('touchend', finish, { passive: true });
  head.addEventListener('touchcancel', finish, { passive: true });
}
bindSheetSwipe('thread-side', () => { threadId = null; renderThread(); });
bindSheetSwipe('notes-side', () => toggleNotes(false));

window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (!$('modal').hidden || !$('settings-modal').hidden || !$('invite-modal').hidden) return;
  if (!$('plus-menu').hidden || !$('pins-pop').hidden || !$('head-menu').hidden) return;
  if (codeOn || document.body.classList.contains('rooms-open')) return;
  const b = document.body.classList;
  if (b.contains('friends-open')) { b.remove('friends-open'); return; }
  if (threadId) { threadId = null; renderThread(); return; }
  if (b.contains('notes-open')) toggleNotes(false);
});

// ── 모바일 키보드 올라올 때 하단 탭 자동 숨김 ──
let kbdFocused = false;
function syncKbd() {
  const vv = window.visualViewport;
  const shrunk = vv ? vv.height < window.innerHeight * 0.78 : false;
  document.body.classList.toggle('kbd-open', isMobile() && (kbdFocused || shrunk));
}
document.addEventListener('focusin', e => {
  if (e.target && (e.target.id === 'input' || e.target.id === 'thread-input')) { kbdFocused = true; syncKbd(); }
});
document.addEventListener('focusout', e => {
  if (e.target && (e.target.id === 'input' || e.target.id === 'thread-input')) { kbdFocused = false; setTimeout(syncKbd, 120); }
});
if (window.visualViewport) window.visualViewport.addEventListener('resize', syncKbd);
window.addEventListener('resize', syncKbd);

// ── 대화창 ‘맨 아래로’ 플로팅 버튼 ──
function syncScrollBtn() {
  const log = $('log'), btn = $('scroll-bottom');
  if (!log || !btn) return;
  const show = !homeOn && !docsOn && !isOrgOn() && !codeOn && typeof view !== 'undefined' && view === 'chat'
    && (log.scrollHeight - log.scrollTop - log.clientHeight > 240);
  btn.hidden = !show;
}
$('log').addEventListener('scroll', syncScrollBtn, { passive: true });
$('scroll-bottom').addEventListener('click', () => {
  const log = $('log');
  log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' });
  $('scroll-bottom').hidden = true;
});
new MutationObserver(syncScrollBtn).observe($('log'), { childList: true });
document.getElementById('view-tabs').addEventListener('click', () => setTimeout(syncScrollBtn, 20));

// ── 모바일 롱프레스(꾹 누르기) & 데스크톱 우클릭 반응형 컨텍스트 메뉴 ──
let lpSuppressUntil = 0;
document.addEventListener('click', e => {
  if (Date.now() < lpSuppressUntil) { e.preventDefault(); e.stopPropagation(); }
}, true);
function bindLongPress(root, selector, onTrigger) {
  if (!root) return;
  let timer = null, startX = 0, startY = 0, targetEl = null;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } targetEl = null; };
  root.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return cancel();
    const el = e.target.closest(selector);
    if (!el || e.target.closest('input, textarea, select, a')) return;
    const t = e.touches[0];
    startX = t.clientX; startY = t.clientY; targetEl = el;
    timer = setTimeout(() => {
      timer = null;
      if (!targetEl) return;
      lpSuppressUntil = Date.now() + 450;
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (_) {}
      onTrigger(targetEl, { x: startX, y: startY });
    }, 450);
  }, { passive: true });
  root.addEventListener('touchmove', e => {
    if (!timer || !e.touches.length) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - startX, t.clientY - startY) > 10) cancel();
  }, { passive: true });
  root.addEventListener('touchend', cancel, { passive: true });
  root.addEventListener('touchcancel', cancel, { passive: true });
}

// 1) 문서함 폴더 칩: 꾹 누르기(모바일) / 우클릭(데스크톱)
function openFolderMenu(el, pos) {
  const name = el.dataset.folder;
  if (!name || name === '일반') return;
  openActionMenu({
    x: pos.x, y: pos.y,
    title: `폴더 · ${name}`,
    items: [
      {
        label: '이름 바꾸기',
        onClick: () => {
          openModal(`<h4>폴더 이름 바꾸기</h4>
            <input id="folder-rename-input" value="${esc(name)}" maxlength="10" placeholder="새 폴더 이름">
            <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="primary" id="folder-rename-ok">바꾸기</button></div>`);
          const inp = $('folder-rename-input');
          inp.focus(); inp.select();
          const submit = async () => {
            const to = inp.value.trim();
            if (!to || to === name) return closeModal();
            if (await folderOp({ op: 'rename', name, to }, `${name} → ${to}`)) {
              if (docsFolder === name) docsFolder = to;
              closeModal();
            }
          };
          $('folder-rename-ok').addEventListener('click', submit);
          inp.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) submit(); });
        },
      },
      { hr: true },
      {
        label: '폴더 지우기',
        danger: true,
        onClick: () => {
          openModal(`<h4>‘${esc(name)}’ 폴더를 지울까요?</h4>
            <p class="muted">폴더 안에 들어 있던 문서는 ‘일반’으로 옮겨져요.</p>
            <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="danger-btn" id="folder-del-ok">지우기</button></div>`);
          $('folder-del-ok').addEventListener('click', async () => {
            if (await folderOp({ op: 'remove', name }, `${name} 폴더를 지웠어요. 들어 있던 문서는 '일반'으로 옮겼어요`)) closeModal();
          });
        },
      },
    ],
  });
}
bindLongPress($('docs-folders'), '.df-item[data-folder]', openFolderMenu);
$('docs-folders').addEventListener('contextmenu', e => {
  const el = e.target.closest('.df-item[data-folder]');
  if (!el || !el.dataset.folder || el.dataset.folder === '일반') return;
  e.preventDefault();
  openFolderMenu(el, { x: e.clientX, y: e.clientY });
});

// 2) 대화방·댓글창 메시지: 꾹 누르기(모바일) / 우클릭(데스크톱)
const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '🔥'];
function openMessageMenu(msgEl, pos) {
  const acts = msgEl.querySelector('.msg-actions');
  if (!acts) return;
  const id = msgEl.dataset.id;
  const labels = { reply: '댓글 달기', copy: '복사', todoc: '문서로 옮기기', edit: '고치기', delete: '삭제' };
  const items = [];
  acts.querySelectorAll('button[data-act]').forEach(btn => {
    const act = btn.dataset.act;
    if (act === 'react') return;
    if (act === 'delete') items.push({ hr: true });
    items.push({
      label: labels[act] || btn.getAttribute('title') || act,
      danger: act === 'delete',
      onClick: () => btn.click(),
    });
  });
  const quickHtml = QUICK_EMOJIS.map(em => `<button type="button" data-qact="${em}" aria-label="${em} 반응">${em}</button>`).join('');
  openActionMenu({
    x: pos.x, y: pos.y,
    quickHtml,
    onQuick: async em => {
      const res = await postJson(`/api/rooms/${ROOM}/messages/${id}/react`, { emoji: em });
      if (res && !res.error) render(res);
    },
    items,
    id,
  });
}
['log', 'thread-log'].forEach(listId => {
  const root = $(listId);
  bindLongPress(root, '.msg[data-id]', openMessageMenu);
  root.addEventListener('contextmenu', e => {
    if (window.getSelection && window.getSelection().toString()) return;
    if (e.target.closest('a, code, pre, button, input, textarea')) return;
    const msgEl = e.target.closest('.msg[data-id]');
    if (!msgEl || !msgEl.querySelector('.msg-actions')) return;
    e.preventDefault();
    openMessageMenu(msgEl, { x: e.clientX, y: e.clientY });
  });
});

// 3) 방 목록 & 친구 목록: 꾹 누르기(모바일) / 우클릭(데스크톱)
function openRoomContextMenu(el, pos) {
  const id = el.dataset.room;
  const r = roomsList.find(x => x.id === id);
  if (!r) return;
  const only = roomsList.length <= 1;
  openActionMenu({
    x: pos.x, y: pos.y,
    title: `# ${r.name}`,
    items: [
      { label: '방 메뉴 열기 (이름 바꾸기·삭제)', onClick: () => roomMenu(id) },
    ].slice(0, 0).concat([
      { label: '이름 바꾸기', onClick: () => { roomMenu(id); const b = document.querySelector('[data-modal="room-rename"]'); if (b) b.click(); } },
      { hr: true },
      { label: '방 지우기', danger: true, disabled: only, title: only ? '방이 하나뿐이라 지울 수 없어요' : '', onClick: () => { roomMenu(id); const b = document.querySelector('[data-modal="room-delete"]'); if (b) b.click(); } },
    ]),
  });
}
bindLongPress($('rooms'), '.room[data-room]', openRoomContextMenu);
$('rooms').addEventListener('contextmenu', e => {
  const el = e.target.closest('.room[data-room]');
  if (!el) return;
  e.preventDefault();
  openRoomContextMenu(el, { x: e.clientX, y: e.clientY });
});
bindLongPress($('friends-side'), '.friend', (row, pos) => {
  const more = row.querySelector('[data-more]');
  if (more) openMenu(pos, more.dataset.more);
});
