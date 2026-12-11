// ── 전역 빠른 이동 / 통합 검색 커맨드 팔레트 (Cmd+K / Ctrl+K) ──
let paletteOpen = false;
let paletteIdx = 0;
let paletteItems = [];
let paletteMsgHits = [];
let paletteMsgQuery = '';
let paletteSearchTimer = null;

function jumpToRoomMessage(roomId, msgId, parentId) {
  switchRoom(roomId);
  setRooms(false);
  const target = parentId || msgId;
  const wait = (n = 0) => {
    if (room && room.id === roomId && document.querySelector(`[data-mid="${target}"]`)) {
      jumpTo(target);
      if (parentId && typeof openThread === 'function') openThread(parentId);
      return;
    }
    if (n < 30) setTimeout(() => wait(n + 1), 100);
  };
  setTimeout(wait, 40);
}

function buildPaletteItems(q) {
  const needle = (q || '').trim().toLowerCase();
  const out = [];
  const push = (group, label, sub, act, searchStr = '') => {
    const hay = `${label} ${sub} ${searchStr}`.toLowerCase();
    if (needle && !hay.includes(needle)) return;
    out.push({ group, label, sub, act });
  };

  // 1) 탭·도구
  push('이동', '홈 (받은 일)', '탭', () => { setHome(true); setRooms(false); }, 'home');
  push('이동', '문서함', '탭', () => openDocs(), 'docs');
  push('이동', '코드', '탭', () => openCode(), 'code github');
  push('이동', '조직', '탭', () => openOrg(true), 'org team rank');
  push('이동', '설정 (공용)', '계정 · 화면 · 알림', () => openSettings('account'), 'settings theme account');
  push('이동', '방 설정', '현재 대화방', () => openSettings('room'), 'room settings mode');

  // 2) 채팅방
  (roomsList || []).forEach(r => {
    const n = unreadIn(r);
    push('채팅방', `# ${r.name}`, n ? `안 읽음 ${n}` : '대화방', () => { switchRoom(r.id); setRooms(false); }, r.id);
  });

  // 3) 문서함
  if (docsData && docsData.docs) {
    docsData.docs.slice(0, 120).forEach(d => {
      push('문서함', `D${d.no} · ${d.title}`, `${d.kind} · ${d.status}`, () => openDoc(d.no), `${d.authorName || ''} ${d.assigneeName || ''}`);
    });
  }

  // 4) 코드 파일 (트리가 로드되어 있으면)
  if (typeof code !== 'undefined' && code && Array.isArray(code.tree) && needle) {
    let added = 0;
    for (const f of code.tree) {
      if (f.type !== 'blob') continue;
      if (!f.path.toLowerCase().includes(needle)) continue;
      push('코드', f.path.split('/').pop(), f.path, () => {
        if (!codeOn) openCode();
        if (typeof showCodeFile === 'function') showCodeFile(f.path);
      }, f.path);
      if (++added >= 10) break;
    }
  }

  // 5) 전체 방 대화 내용 전문 검색 결과
  if (needle.length >= 2 && paletteMsgQuery === needle && paletteMsgHits.length) {
    paletteMsgHits.forEach(h => {
      out.push({
        group: '대화 내용',
        label: h.text,
        sub: `${h.who} · #${h.roomName}`,
        act: () => jumpToRoomMessage(h.room, h.id, h.parent),
      });
    });
  }

  return out.slice(0, 35);
}

function hlMatch(text, needle) {
  const s = String(text || '');
  if (!needle) return esc(s);
  const idx = s.toLowerCase().indexOf(needle);
  if (idx < 0) return esc(s);
  return esc(s.slice(0, idx)) + '<mark class="pal-hl">' + esc(s.slice(idx, idx + needle.length)) + '</mark>' + esc(s.slice(idx + needle.length));
}

function renderPalette() {
  const list = $('palette-list');
  const q = $('palette-input').value;
  const needle = q.trim().toLowerCase();
  paletteItems = buildPaletteItems(q);
  if (paletteIdx >= paletteItems.length) paletteIdx = Math.max(0, paletteItems.length - 1);
  if (!paletteItems.length) {
    list.innerHTML = '<div class="pal-empty">일치하는 항목이 없어요</div>';
    return;
  }
  let lastGroup = '';
  list.innerHTML = paletteItems.map((it, i) => {
    const head = it.group !== lastGroup ? `<div class="pal-group">${esc(it.group)}</div>` : '';
    lastGroup = it.group;
    return `${head}<button type="button" class="pal-item${i === paletteIdx ? ' on' : ''}" data-pidx="${i}">
      <span class="pal-label">${hlMatch(it.label, needle)}</span>
      <span class="pal-sub">${hlMatch(it.sub, needle)}</span>
    </button>`;
  }).join('');
  const active = list.querySelector('.pal-item.on');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function schedulePaletteSearch() {
  clearTimeout(paletteSearchTimer);
  const needle = $('palette-input').value.trim().toLowerCase();
  if (needle.length < 2) {
    paletteMsgHits = [];
    paletteMsgQuery = '';
    return;
  }
  paletteSearchTimer = setTimeout(async () => {
    try {
      const r = await fetch(`/api/search?q=${encodeURIComponent(needle)}`);
      if (!r.ok) return;
      const d = await r.json();
      if (!paletteOpen || $('palette-input').value.trim().toLowerCase() !== needle) return;
      paletteMsgQuery = needle;
      paletteMsgHits = d.hits || [];
      renderPalette();
    } catch (_) {}
  }, 180);
}

async function openPalette() {
  if (paletteOpen) return;
  closeMenu();
  paletteOpen = true;
  paletteIdx = 0;
  paletteMsgHits = [];
  paletteMsgQuery = '';
  $('palette').hidden = false;
  const inp = $('palette-input');
  inp.value = '';
  renderPalette();
  inp.focus();
  if (!docsData) {
    try {
      const r = await fetch('/api/docs');
      if (r.ok) { docsData = await r.json(); if (paletteOpen) renderPalette(); }
    } catch (_) {}
  }
}

function closePalette() {
  if (!paletteOpen) return;
  paletteOpen = false;
  clearTimeout(paletteSearchTimer);
  $('palette').hidden = true;
}

$('palette').addEventListener('click', e => {
  if (e.target === $('palette')) return closePalette();
  const b = e.target.closest('[data-pidx]');
  if (!b) return;
  const it = paletteItems[Number(b.dataset.pidx)];
  closePalette();
  if (it && it.act) it.act();
});

$('palette-input').addEventListener('input', () => {
  paletteIdx = 0;
  renderPalette();
  schedulePaletteSearch();
});
$('palette-input').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); return closePalette(); }
  if (e.key === 'ArrowDown') { e.preventDefault(); paletteIdx = (paletteIdx + 1) % Math.max(1, paletteItems.length); return renderPalette(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); paletteIdx = (paletteIdx - 1 + Math.max(1, paletteItems.length)) % Math.max(1, paletteItems.length); return renderPalette(); }
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const it = paletteItems[paletteIdx];
    closePalette();
    if (it && it.act) it.act();
  }
});

window.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (paletteOpen) closePalette(); else openPalette();
  }
});

['rail-search', 'search-row', 'home-search-btn'].forEach(id => {
  const el = $(id);
  if (el) el.addEventListener('click', () => { setRooms(false); openPalette(); });
});
document.addEventListener('click', e => {
  if (e.target.closest('[data-open-palette]')) { setRooms(false); openPalette(); }
});
