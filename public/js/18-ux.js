// 실시간 협업·모바일 손맛 보강: AI 작업 경과 타이머, Pull-to-Refresh, 통합 알림 센터
(() => {
  const NOTIF_KEY = 'seenit.notifReadAt';

  // ── 1. AI 작업 실시간 경과 시간 표시 + '현황' 바로가기 ──
  function fmtElapsed(iso) {
    const sec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if (sec < 60) return `${sec}초`;
    return `${Math.floor(sec / 60)}분 ${sec % 60}초`;
  }
  function tickTypingElapsed() {
    document.querySelectorAll('#typing .typing-elapsed[data-since]').forEach(el => {
      el.textContent = fmtElapsed(el.dataset.since);
    });
  }
  setInterval(tickTypingElapsed, 1000);

  document.addEventListener('click', e => {
    const workBtn = e.target.closest('[data-open-work]');
    if (workBtn) {
      e.preventDefault();
      if (typeof setNotes === 'function') setNotes(true);
      const tab = document.querySelector('#notes-tabs [data-tab="work"]');
      if (tab) tab.click();
    }
  });

  // ── 2. 모바일 Pull-to-Refresh (당겨서 새로고침) ──
  const PTR_SELECTORS = ['#home .app-scroll', '#docs-scroll', '#org .app-scroll', '#log', '#code-main'];
  let ptrStartY = 0;
  let ptrPull = 0;
  let ptrTarget = null;
  let ptrBusy = false;

  function setPtrPill(text, show) {
    const pill = $('ptr-pill');
    if (!pill) return;
    pill.textContent = text;
    pill.hidden = !show;
  }

  async function runPullRefresh() {
    if (ptrBusy) return;
    ptrBusy = true;
    setPtrPill('새로고침 중…', true);
    if (navigator.vibrate) try { navigator.vibrate(10); } catch (_) {}
    try {
      const codeOpen = $('code-view') && !$('code-view').hidden;
      if (codeOpen && typeof loadCode === 'function') {
        await loadCode(true);
      } else {
        if (typeof homeRev !== 'undefined') homeRev = '';
        if (typeof docsRev !== 'undefined') docsRev = '';
        if (typeof roomRev !== 'undefined') roomRev = '';
        if (typeof refresh === 'function') await refresh();
      }
      if (typeof toast === 'function') toast('최신 상태로 새로고침했어요');
    } catch (_) {
      if (typeof toast === 'function') toast('새로고침에 실패했어요', true);
    } finally {
      ptrBusy = false;
      setPtrPill('', false);
    }
  }

  document.addEventListener('touchstart', e => {
    if (ptrBusy || e.touches.length !== 1) return;
    const scroller = e.target.closest(PTR_SELECTORS.join(','));
    if (!scroller || scroller.scrollTop > 2) { ptrTarget = null; return; }
    ptrTarget = scroller;
    ptrStartY = e.touches[0].clientY;
    ptrPull = 0;
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!ptrTarget || ptrBusy || e.touches.length !== 1) return;
    if (ptrTarget.scrollTop > 2) { ptrTarget = null; setPtrPill('', false); return; }
    const dy = e.touches[0].clientY - ptrStartY;
    if (dy > 16) {
      ptrPull = Math.min(110, dy);
      setPtrPill(ptrPull >= 68 ? '↻ 놓으면 새로고침' : '↓ 당겨서 새로고침', true);
    } else if (ptrPull > 0) {
      ptrPull = 0;
      setPtrPill('', false);
    }
  }, { passive: true });

  document.addEventListener('touchend', () => {
    if (!ptrTarget) return;
    const go = ptrPull >= 68;
    ptrTarget = null;
    ptrPull = 0;
    if (go) runPullRefresh();
    else setPtrPill('', false);
  }, { passive: true });

  // ── 3. 통합 알림 센터 (결재 대기 · 나를 부른 글 · 주의 작업) ──
  function getReadAt() { return Number(localStorage.getItem(NOTIF_KEY) || 0); }
  function setReadAt(ts) { try { localStorage.setItem(NOTIF_KEY, String(ts)); } catch (_) {} }

  function buildNotifItems(data) {
    const items = [];
    if (!data) return items;
    for (const d of (data.reviews || [])) {
      items.push({
        kind: 'doc',
        tag: '결재 대기',
        title: `D${d.no} ${d.title}`,
        sub: `${d.authorName || ''} · ${d.kind || '문서'}`,
        at: d.updatedAt || d.createdAt || '',
        no: d.no,
      });
    }
    for (const m of (data.mentions || [])) {
      items.push({
        kind: 'mention',
        tag: '나를 부름',
        title: `${m.who || 'AI'} · ${m.roomName || ''}`,
        sub: (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        at: m.at || '',
        room: m.room,
        mid: m.id,
      });
    }
    for (const w of (data.stuck || [])) {
      items.push({
        kind: 'work',
        tag: w.failed ? '작업 실패' : '주의 작업',
        title: `${w.name || 'AI'} · ${w.roomName || ''}`,
        sub: (w.what || w.error || '진행 상태를 확인해 주세요').slice(0, 80),
        at: w.at || w.queuedAt || '',
        room: w.room,
      });
    }
    items.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0));
    return items;
  }

  function updateNotifBadges(items) {
    const readAt = getReadAt();
    const unread = items.filter(it => (Date.parse(it.at || 0) || Date.now()) > readAt).length;
    const rn = $('rail-notif-n');
    const sn = $('notif-row-n');
    const hn = $('home-notif-n');
    if (rn) { rn.textContent = unread > 99 ? '99+' : (unread ? String(unread) : ''); rn.hidden = !unread; }
    if (sn) { sn.textContent = unread ? String(unread) : ''; }
    if (hn) { hn.textContent = unread > 99 ? '99+' : (unread ? String(unread) : ''); hn.hidden = !unread; }
  }

  async function fetchNotifItems() {
    const res = await fetch('/api/home');
    if (!res.ok) return [];
    const data = await res.json();
    const items = buildNotifItems(data);
    updateNotifBadges(items);
    return items;
  }

  function closeNotifCenter() {
    const ov = $('notif-modal');
    if (ov) ov.hidden = true;
  }

  async function openNotifCenter() {
    const ov = $('notif-modal');
    const list = $('notif-list');
    if (!ov || !list) return;
    document.body.classList.remove('rooms-open', 'friends-open', 'notes-open', 'thread-open');
    if ($('scrim')) $('scrim').hidden = true;
    ov.hidden = false;
    list.innerHTML = '<div class="skel-list" role="status" aria-label="알림을 불러오는 중">' +
      Array.from({ length: 3 }, () =>
        '<div class="skel-card"><span class="loader-bone skel-line w-sm"></span><span class="loader-bone skel-line w-lg"></span><span class="loader-bone skel-line w-md"></span></div>'
      ).join('') + '</div>';
    try {
      const items = await fetchNotifItems();
      const readAt = getReadAt();
      if (!items.length) {
        list.innerHTML = '<div class="notif-empty muted">확인할 알림이 없어요. 결재 대기 문서, 나를 부른 글, 주의 작업이 여기에 모여요.</div>';
        return;
      }
      list.innerHTML = items.map((it, idx) => {
        const isNew = (Date.parse(it.at || 0) || Date.now()) > readAt;
        const when = it.at && typeof ago === 'function' ? ago(it.at) : '';
        return `<button type="button" class="notif-item${isNew ? ' is-new' : ''}" data-nidx="${idx}">
          <div class="notif-top"><span class="notif-tag ${it.kind}">${esc(it.tag)}</span><span class="notif-time muted">${esc(when)}</span></div>
          <div class="notif-title">${esc(it.title)}</div>
          ${it.sub ? `<div class="notif-sub muted">${esc(it.sub)}</div>` : ''}
        </button>`;
      }).join('');
      list._items = items;
    } catch (_) {
      list.innerHTML = '<div class="notif-empty muted">알림을 불러오지 못했어요.</div>';
    }
  }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-open-notif]')) {
      e.preventDefault();
      openNotifCenter();
      return;
    }
    if (e.target.closest('#notif-close') || e.target.id === 'notif-modal') {
      closeNotifCenter();
      return;
    }
    if (e.target.id === 'notif-read-all') {
      setReadAt(Date.now());
      updateNotifBadges([]);
      document.querySelectorAll('#notif-list .notif-item.is-new').forEach(el => el.classList.remove('is-new'));
      if (typeof toast === 'function') toast('모든 알림을 읽음으로 표시했어요');
      return;
    }
    const row = e.target.closest('#notif-list .notif-item');
    if (row) {
      const items = $('notif-list')._items || [];
      const it = items[Number(row.dataset.nidx)];
      closeNotifCenter();
      if (!it) return;
      if (it.kind === 'doc' && typeof openDoc === 'function') {
        if (typeof openDocs === 'function') openDocs();
        openDoc(it.no);
      } else if (it.kind === 'mention' && it.room && typeof switchRoom === 'function') {
        switchRoom(it.room, it.mid);
      } else if (it.kind === 'work' && it.room && typeof switchRoom === 'function') {
        switchRoom(it.room);
        if (typeof setNotes === 'function') setNotes(true);
        const tab = document.querySelector('#notes-tabs [data-tab="work"]');
        if (tab) tab.click();
      }
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('notif-modal') && !$('notif-modal').hidden) closeNotifCenter();
  });

  // 초기 배지 동기화 + 30초 간격 갱신
  setTimeout(() => { fetchNotifItems().catch(() => {}); }, 800);
  setInterval(() => { if (!document.hidden) fetchNotifItems().catch(() => {}); }, 30000);

  // ── 4. 전체 데이터 백업 다운로드 & 서버·외부 접속 상태 진단 ──
  async function loadOpsHealth() {
    const el = $('ops-health');
    if (!el) return;
    try {
      const r = await fetch('/api/health');
      if (!r.ok) { el.textContent = '상태를 불러오지 못했어요.'; return; }
      const h = await r.json();
      const mins = Math.floor((h.uptimeSec || 0) / 60);
      const up = mins >= 60 ? `${Math.floor(mins / 60)}시간 ${mins % 60}분` : `${mins}분`;
      const pub = h.tunnel && h.tunnel.url ? `외부 공개 켜짐 (${h.tunnel.url})` : '외부 공개 꺼짐';
      el.textContent = `가동 ${up} · 메모리 ${h.memoryMB}MB · 방 ${h.rooms}개 · 문서 ${h.docs}건 · 실시간 연결 ${h.sseClients}개 · ${pub}`;
    } catch (_) {
      el.textContent = '상태를 불러오지 못했어요.';
    }
  }

  document.addEventListener('click', e => {
    if (e.target.id === 'backup-json-btn') {
      location.href = '/api/backup?format=json';
      if (typeof toast === 'function') toast('전체 JSON 백업을 내려받아요');
      return;
    }
    if (e.target.id === 'backup-md-btn') {
      location.href = '/api/backup?format=md';
      if (typeof toast === 'function') toast('전체 Markdown 내보내기를 내려받아요');
      return;
    }
    if (e.target.closest('#settings-btn, [data-hm="settings-btn"], [data-open-settings], .set-nav [data-cat="phone"]')) {
      setTimeout(loadOpsHealth, 50);
    }
  });
})();
