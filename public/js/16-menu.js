// ── 공용 반응형 컨텍스트 메뉴 (데스크톱 팝오버 · 모바일 바텀 액션시트) & 롱프레스 ──
let menuHandlers = [];

function openActionMenu({ x = 0, y = 0, anchor = null, title = '', quickHtml = '', items = [], onQuick = null, id = '', mode = 'action' }) {
  const menu = $('menu');
  menuHandlers = [];
  menu.dataset.id = id;
  menu.dataset.mode = mode;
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

function closeMenu() {
  const menu = $('menu');
  if (!menu) return;
  menu.hidden = true;
  menu._onQuick = null;
  menuHandlers = [];
  document.body.classList.remove('menu-open');
}

document.addEventListener('click', e => {
  if (!$('menu').hidden && !e.target.closest('#menu') && !e.target.closest('[data-more]') && !e.target.closest('[data-room-more]')) closeMenu();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('menu').hidden) closeMenu();
});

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

// ── 모바일 롱프레스(꾹 누르기) 헬퍼 ──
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

// ── 1) 문서함 폴더 칩: 꾹 누르기(모바일) / 우클릭(데스크톱) ──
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

// ── 2) 문서함 카드·행: 꾹 누르기(모바일) / 우클릭(데스크톱) ──
function openDocContextMenu(el, pos) {
  const no = Number(el.dataset.doc);
  if (!no) return;
  const doc = docsData && (docsData.docs || []).find(d => d.no === no);
  const title = doc ? `D${no} · ${doc.title}` : `D${no}`;
  openActionMenu({
    x: pos.x, y: pos.y,
    title,
    items: [
      { label: '열기', onClick: () => openDoc(no) },
      { label: '편집하기', onClick: () => openDoc(no, { editing: true }) },
      {
        label: `문서 번호 복사 (D${no})`,
        onClick: async () => {
          try { await navigator.clipboard.writeText(`D${no}`); toast(`D${no} 복사했어요`); } catch (_) { toast('복사하지 못했어요', true); }
        },
      },
      { hr: true },
      {
        label: '문서 지우기',
        danger: true,
        onClick: () => {
          openModal(`<h4>D${no} 문서를 지울까요?</h4>
            <p class="muted">${esc(doc ? doc.title : '')}</p>
            <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="danger-btn" id="doc-ctx-del">지우기</button></div>`);
          $('doc-ctx-del').addEventListener('click', async () => {
            if (await docAct(no, 'delete', {})) { closeModal(); toast('문서를 지웠어요'); }
          });
        },
      },
    ],
  });
}
bindLongPress($('docs-list'), '[data-doc]', openDocContextMenu);
$('docs-list').addEventListener('contextmenu', e => {
  const el = e.target.closest('[data-doc]');
  if (!el || e.target.closest('input')) return;
  e.preventDefault();
  openDocContextMenu(el, { x: e.clientX, y: e.clientY });
});

// ── 3) 대화방·댓글창 메시지: 꾹 누르기(모바일) / 우클릭(데스크톱) ──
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

// ── 4) 방 목록 (⋯ 버튼 · 우클릭 · 모바일 롱프레스 통일) & 친구 목록 ──
function openRoomContextMenu(el, pos, anchor = null) {
  const id = typeof el === 'string' ? el : el.dataset.room;
  const r = roomsList.find(x => x.id === id);
  if (!r) return;
  const only = roomsList.length <= 1;
  openActionMenu({
    anchor,
    x: pos ? pos.x : 0,
    y: pos ? pos.y : 0,
    title: `# ${r.name}`,
    id,
    mode: 'room',
    items: [
      { label: '이름 바꾸기', onClick: () => { roomMenu(id); const b = document.querySelector('[data-modal="room-rename"]'); if (b) b.click(); } },
      { hr: true },
      { label: '방 지우기', danger: true, disabled: only, title: only ? '방이 하나뿐이라 지울 수 없어요' : '', onClick: () => { roomMenu(id); const b = document.querySelector('[data-modal="room-delete"]'); if (b) b.click(); } },
    ],
  });
}
bindLongPress($('rooms'), '.room[data-room]', (el, pos) => openRoomContextMenu(el, pos));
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

// ── 5) 코드 파일·폴더: 꾹 누르기(모바일) / 우클릭(데스크톱) ──
function openCodeItemMenu(el, pos) {
  const p = el.dataset.path || el.dataset.dir || el.dataset.crumb;
  if (!p) return;
  openActionMenu({
    x: pos.x, y: pos.y,
    title: p,
    items: [
      { label: '열기', onClick: () => el.click() },
      { label: '채팅에 인용', onClick: () => { if (typeof quoteCodeToChat === 'function') quoteCodeToChat(p); } },
      {
        label: '경로 복사',
        onClick: async () => {
          try { await navigator.clipboard.writeText(p); toast('경로를 복사했어요'); } catch (_) { toast('복사하지 못했어요', true); }
        },
      },
    ],
  });
}
bindLongPress($('code-view'), '.ct-row, .cd-row', openCodeItemMenu);
$('code-view').addEventListener('contextmenu', e => {
  const el = e.target.closest('.ct-row, .cd-row');
  if (!el || !(el.dataset.path || el.dataset.dir || el.dataset.crumb)) return;
  e.preventDefault();
  openCodeItemMenu(el, { x: e.clientX, y: e.clientY });
});
