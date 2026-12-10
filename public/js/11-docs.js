// ── 문서함 ──
let docsOn = false;
let docsData = null;
let docsKey = '';
let docsFilter = 'all';
let docsFolder = ''; // '' = 모든 폴더
let docsRoomsAt = 0;
let openDocNo = null;
function openDocs() {
  if (codeOn) { closeCode(); if (docsOn) { refresh(); return; } }
  if (docsOn && !$('doc-page').hidden) { showDocPage(false); return; }
  if (homeOn) { homeOn = false; document.body.classList.remove('home'); $('home').hidden = true; }
  docsOn = true;
  document.body.classList.add('docs');
  document.body.classList.remove('thread-open', 'notes-open');
  $('docs').hidden = false;
  history.replaceState(null, '', '#docs');
  document.title = '문서함 · SeenIt';
  docsKey = roomsKey = '';
  ui.view = 'docs'; saveUi();
  setRooms(false);
  refresh();
}
function leaveDocs() {
  docsOn = false;
  openDocNo = null; docEditing = false; docsSelectMode = false; docsSelected.clear();
  $('docs-list').hidden = false; $('doc-page').hidden = true; $('docs').classList.remove('page');
  document.body.classList.remove('docs');
  $('docs').hidden = true;
  roomsKey = '';
}
$('rail-docs').addEventListener('click', openDocs);
$('docs-row').addEventListener('click', openDocs);
$('docs-rooms-toggle').addEventListener('click', () => setRooms(true));

// 직급은 조직 화면에서 바뀐다: 서버가 주는 rankList(낮음 → 높음) · ranks(id → 이름). 대표는 늘 5
const OWNER_RANK = 5;
let orgData = null;
const rankSrc = () => orgData || docsData || { ranks: { 1: '사원', 2: '대리', 3: '과장', 4: '부장', 5: '대표' }, rankList: [1, 2, 3, 4].map(id => ({ id })) };
const rankName = id => (Number(id) === OWNER_RANK ? '대표' : (rankSrc().ranks || {})[id] || '');
const rankLv = id => (Number(id) === OWNER_RANK ? 1e6 : (rankSrc().rankList || []).findIndex(r => r.id === Number(id)) + 1);
const rankIds = () => (rankSrc().rankList || []).map(r => r.id);
const docNeedsMe = d => d.status === '검토 중' && d.stage === OWNER_RANK;
function docMemberLook(id) {
  if (!docsData) return { id };
  return docsData.members.find(m => m.id === id) || { id };
}
let docsView = ui.docsView || 'table';
let docEditing = false;
let openDocAt = '';
let docsSelectMode = false;
const docsSelected = new Set();
let docsShownNos = [];
const HIDDEN_STATUSES = new Set(['완료', '기각']);
const docsStatuses = new Set(Array.isArray(ui.docsStatuses) ? ui.docsStatuses : []);
let docsShowClosed = !!ui.docsShowClosed;
let docsSearch = '';
let docsSearchTimer = null;
const NO_APPROVAL = new Set(['공유', '참고', '안건']);
const stPill = st => `<span class="st" data-st="${esc(st)}">${esc(st)}</span>`;
const stageText = x => (NO_APPROVAL.has(x.status) ? '결재 없음' : x.status === '검토 중' && x.stage ? (x.stage === OWNER_RANK ? '내 확인' : `${x.stageName} 검토`) : x.status === '완료' ? '결재 끝' : '');
function matchesDocSearch(x, q) {
  if (!q) return true;
  if (('d' + x.no).includes(q) || String(x.no) === q) return true;
  return (x.title || '').toLowerCase().includes(q)
    || (x.authorName || '').toLowerCase().includes(q)
    || (x.assigneeName || '').toLowerCase().includes(q)
    || (x.body || '').toLowerCase().includes(q);
}
function renderDocs() {
  const d = docsData;
  if (!d || !d.docs) return;
  const mineN = d.docs.filter(docNeedsMe).length;
  $('rail-docs-n').hidden = !mineN; $('rail-docs-n').textContent = mineN;
  $('docs-row-sub').textContent = mineN || '';
  const tipEl = $('docs-folder-tip');
  if (tipEl) {
    tipEl.hidden = !!ui.docsFolderTipSeen;
    if (!ui.docsFolderTipSeen && !tipEl.innerHTML) {
      tipEl.innerHTML = '<span>왼쪽 폴더로 문서를 나눠 보고 <b>+ 새 폴더</b>로 직접 추가할 수 있어요. 채팅에서 <code>!문서:개발</code>처럼 폴더를 지정할 수도 있어요.</span><button type="button" class="ghost small" id="docs-tip-close">확인</button>';
    }
  }
  // 열어 둔 문서가 다른 사람 손에 바뀌었으면 다시 그린다 (쓰는 중이면 그대로 둔다)
  if (openDocNo && !docEditing) {
    const cur = d.docs.find(x => x.no === openDocNo);
    const typing = $('dc-text') && $('dc-text').value.trim();
    if (cur && cur.updatedAt !== openDocAt && !typing) { openDocAt = cur.updatedAt; drawDoc(cur); }
  }
  // 폴더 이름을 쓰는 중이면 다시 그리기를 미룬다 (1분마다 다시 그려 입력이 날아가지 않게)
  const a = document.activeElement;
  if ((a && a.tagName === 'INPUT' && a.closest('#docs-folders')) || ($('df-add-name') && $('df-add-name').value)) return;
  if (docsView !== 'table') { docsSelectMode = false; docsSelected.clear(); }
  const liveNos = new Set(d.docs.map(x => x.no));
  for (const no of docsSelected) if (!liveNos.has(no)) docsSelected.delete(no);
  const selBtn = $('docs-select-btn');
  selBtn.hidden = docsView !== 'table';
  selBtn.textContent = docsSelectMode ? '취소' : '선택';
  const q = docsSearch.trim().toLowerCase();
  const key = JSON.stringify([d.docs.map(x => [x.no, x.status, x.stage, x.updatedAt, x.title, x.comments.length, x.kind]), d.kinds, docsFilter, docsFolder, docsView, docsSelectMode, [...docsSelected].sort((x, y) => x - y), [...docsStatuses].sort(), docsShowClosed, q, Math.floor(Date.now() / 60000)]);
  if (key === docsKey) return;
  docsKey = key;
  $('docs-views').querySelectorAll('[data-dv]').forEach(b => b.classList.toggle('on', b.dataset.dv === docsView));
  // 폴더: 왼쪽 목록(좁으면 위 칩). '내 확인 필요'는 폴더와 상관없이
  if (docsFolder && !d.kinds.includes(docsFolder)) docsFolder = '';
  const inFolder = d.docs.filter(x => !docsFolder || x.kind === docsFolder);
  $('docs-folders').innerHTML = `<button type="button" class="df-item ${docsFolder ? '' : 'on'}" data-folder=""><span>전체</span><b>${d.docs.length}</b></button>`
    + d.kinds.map(k => `<div class="df-row"><button type="button" class="df-item ${docsFolder === k ? 'on' : ''}" data-folder="${esc(k)}"><span>${esc(k)}</span><b>${d.docs.filter(x => x.kind === k).length || ''}</b></button>${k === '일반' ? '' : `<span class="df-tools"><button type="button" data-folder-rename="${esc(k)}" title="이름 바꾸기" aria-label="${esc(k)} 이름 바꾸기">${ICON.pen}</button><button type="button" data-folder-remove="${esc(k)}" title="지우기" aria-label="${esc(k)} 폴더 지우기">×</button></span>`}</div>`).join('')
    + '<form class="df-add" id="df-add"><input id="df-add-name" maxlength="10" placeholder="+ 새 폴더" aria-label="새 폴더 이름"></form>';
  const filters = [['all', '전체', inFolder.length], ['me', '내 확인 필요', mineN]];
  $('docs-filter').innerHTML = filters.map(([k, label, n]) => `<button type="button" data-df="${k}" class="${docsFilter === k ? 'on' : ''}">${esc(label)}${n ? `<b>${n}</b>` : ''}</button>`).join('');
  const base = docsFilter === 'me' ? d.docs.filter(docNeedsMe) : inFolder;
  const searched = q ? base.filter(x => matchesDocSearch(x, q)) : base;
  const hiddenClosed = searched.filter(x => HIDDEN_STATUSES.has(x.status)).length;
  const shown = (docsStatuses.size
    ? searched.filter(x => docsStatuses.has(x.status))
    : docsShowClosed ? searched : searched.filter(x => !HIDDEN_STATUSES.has(x.status)))
    .slice().sort((a, b) => (docNeedsMe(b) - docNeedsMe(a)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const stBar = $('docs-status-bar');
  if (stBar) {
    const chips = d.statuses.map(st => {
      const cnt = searched.filter(x => x.status === st).length;
      const on = docsStatuses.has(st);
      const dim = !docsStatuses.size && !docsShowClosed && HIDDEN_STATUSES.has(st);
      return `<button type="button" class="dst-chip${on ? ' on' : ''}${dim ? ' dim' : ''}" data-dst="${esc(st)}">${esc(st)}${cnt ? `<b>${cnt}</b>` : ''}</button>`;
    }).join('');
    const clearBtn = docsStatuses.size ? '<button type="button" class="dst-clear" data-dst-clear>초기화</button>' : '';
    const closedBtn = !docsStatuses.size && hiddenClosed > 0
      ? `<button type="button" class="docs-hidden-toggle" data-toggle-closed>${docsShowClosed ? '완료·기각 숨기기' : `숨긴 ${hiddenClosed}건 보기`}</button>` : '';
    stBar.innerHTML = `<div class="dst-chips">${chips}${clearBtn}</div>${closedBtn}`;
  }
  docsShownNos = shown.map(x => x.no);
  $('dtable').hidden = docsView !== 'table';
  $('board').hidden = docsView !== 'board';
  $('dtable').classList.toggle('selecting', docsSelectMode && docsView === 'table');
  const bulkBar = $('docs-bulk-bar');
  const allChecked = shown.length > 0 && shown.every(x => docsSelected.has(x.no));
  bulkBar.hidden = !docsSelectMode || docsView !== 'table';
  if (!bulkBar.hidden) {
    const n = docsSelected.size;
    bulkBar.innerHTML = `<span class="bulk-count"><b>${n}</b>개 선택됨</span>
      <button type="button" class="ghost small round" data-bulk="all">${allChecked ? '전체 해제' : '전체 선택'}</button>
      <span class="bulk-move">
        <select id="docs-bulk-folder" aria-label="이동할 폴더" ${n ? '' : 'disabled'}>${d.kinds.map(k => `<option value="${esc(k)}"${k === docsFolder ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select>
        <button type="button" class="ghost small round" data-bulk="move" ${n ? '' : 'disabled'}>이동</button>
      </span>
      <button type="button" class="ghost small round rank-del-btn" data-bulk="delete" ${n ? '' : 'disabled'}>삭제</button>
      <button type="button" class="ghost small round" data-bulk="cancel">취소</button>`;
  }
  const emptyMsg = q || docsStatuses.size
    ? '조건에 맞는 문서가 없어요.'
    : hiddenClosed > 0 && !docsShowClosed
      ? `진행 중인 문서가 없어요. 완료·기각 문서 ${hiddenClosed}건이 숨겨져 있어요.`
      : '문서가 없어요. AI에게 "보고서로 써 줘"라고 하거나 새 문서를 만들어 보세요.';
  const emptyAct = q || docsStatuses.size
    ? '<button type="button" class="ghost small" data-docs-reset>검색어·필터 초기화</button>'
    : hiddenClosed > 0 && !docsShowClosed
      ? `<button type="button" class="ghost small" data-toggle-closed>숨긴 ${hiddenClosed}건 보기</button>`
      : '<button type="button" class="ghost small" data-dnew>새 문서 만들기</button>';
  if (docsView === 'table') {
    $('dtable').innerHTML = `<div class="drow head"><span>${docsSelectMode ? `<input type="checkbox" class="dchk" id="docs-check-all" ${allChecked ? 'checked' : ''} aria-label="전체 선택">` : ''}제목</span><span>상태</span><span>결재</span><span>작성</span><span>담당</span><span>폴더</span><span>수정</span></div>`
      + shown.map(x => {
        const checked = docsSelected.has(x.no);
        return `<button type="button" class="drow ${docNeedsMe(x) ? 'mine' : ''}${docsSelectMode && checked ? ' selected' : ''}" data-doc="${x.no}">
        <span class="dt">${docsSelectMode ? `<input type="checkbox" class="dchk" data-dchk="${x.no}" ${checked ? 'checked' : ''} aria-label="D${x.no} 선택">` : ''}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7.5l4.5 4.5v12.5h-12z"/><path d="M13.5 3.5V8.5h5"/></svg><span class="dt-title">${esc(x.title)}</span> <small>D${x.no}</small>${x.deleteRequest ? '<span class="st del-tag">삭제 요청</span>' : ''}</span>
        <span>${stPill(x.status)}</span><span class="dm">${esc(stageText(x))}</span>
        <span class="dm">${esc(x.authorName)}${crownIf(x.author)}</span><span class="dm">${esc(x.assigneeName || '')}${x.assigneeName ? crownIf(x.assignee) : ''}</span>
        <span class="dm">${esc(x.kind)}</span><span class="dm">${esc(ago(x.updatedAt))}</span></button>`;
      }).join('')
      + (shown.length ? '' : `<div class="dtable-empty"><span>${emptyMsg}</span>${emptyAct}</div>`)
      + '<button type="button" class="dtable-new" data-dnew>＋ 새 문서</button>'
      + ((docsData.withdrawn || []).length ? `<button type="button" class="dtable-new muted" data-withdrawn>회수된 문서 ${docsData.withdrawn.length}개</button>` : '');
  } else {
    const boardStatuses = docsStatuses.size ? d.statuses.filter(st => docsStatuses.has(st)) : (docsShowClosed ? d.statuses : d.statuses.filter(st => !HIDDEN_STATUSES.has(st)));
    if (!shown.length && (q || docsStatuses.size || (hiddenClosed > 0 && !docsShowClosed))) {
      $('board').innerHTML = `<div class="board-empty"><span>${emptyMsg}</span>${emptyAct}</div>`;
    } else {
      $('board').innerHTML = boardStatuses.map(st => {
        const items = shown.filter(x => x.status === st);
        return `<section class="col${items.length ? '' : ' empty'}" data-st="${st}"><div class="col-head"><i></i>${st}<span class="n">${items.length}</span></div><div class="col-list">${items.map(x => `
          <button type="button" class="dcard ${docNeedsMe(x) ? 'mine' : ''}" data-doc="${x.no}">
            <b>${esc(x.title)}</b>
            <span class="meta"><span class="tag">D${x.no}</span><span class="tag">${esc(x.kind)}</span>${stageText(x) ? `<span class="tag ${x.stage === OWNER_RANK ? 'me' : 'stage'}">${esc(stageText(x))}</span>` : ''}</span>
            <span class="meta">${esc(x.authorName)}${crownIf(x.author)}${x.assigneeName && x.assigneeName !== x.authorName ? ` → ${esc(x.assigneeName)}${crownIf(x.assignee)}` : ''} · ${esc(ago(x.updatedAt))}</span>
          </button>`).join('') || '<div class="col-empty">없음</div>'}</div></section>`;
      }).join('');
    }
  }
}
$('docs-select-btn').addEventListener('click', () => {
  docsSelectMode = !docsSelectMode;
  if (!docsSelectMode) docsSelected.clear();
  docsKey = '';
  renderDocs();
});
$('docs-bulk-bar').addEventListener('click', async e => {
  const b = e.target.closest('[data-bulk]');
  if (!b) return;
  const act = b.dataset.bulk;
  if (act === 'cancel') { docsSelectMode = false; docsSelected.clear(); docsKey = ''; return renderDocs(); }
  if (act === 'all') {
    const allChecked = docsShownNos.length > 0 && docsShownNos.every(no => docsSelected.has(no));
    if (allChecked) docsShownNos.forEach(no => docsSelected.delete(no));
    else docsShownNos.forEach(no => docsSelected.add(no));
    docsKey = '';
    return renderDocs();
  }
  const nos = [...docsSelected];
  if (!nos.length) return;
  let msg = '';
  if (act === 'move') {
    const kind = $('docs-bulk-folder').value;
    const res = await postJson('/api/docs/bulk', { op: 'move', nos, kind });
    if (res.error) return toast(res.error, true);
    msg = `${res.count}개 문서를 '${kind}' 폴더로 옮겼어요`;
  } else if (act === 'delete') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `${nos.length}개 지우기?`; return; }
    const res = await postJson('/api/docs/bulk', { op: 'delete', nos });
    if (res.error) return toast(res.error, true);
    msg = `${res.count}개 문서를 지웠어요`;
  }
  docsSelectMode = false; docsSelected.clear(); docsKey = ''; hashDocs.at = 0;
  await refresh();
  if (msg) toast(msg);
});
$('docs-filter').addEventListener('click', e => { const b = e.target.closest('[data-df]'); if (b) { docsFilter = b.dataset.df; docsKey = ''; renderDocs(); } });
$('docs-views').addEventListener('click', e => { const b = e.target.closest('[data-dv]'); if (b) { docsView = ui.docsView = b.dataset.dv; saveUi(); docsKey = ''; renderDocs(); } });
$('docs-status-bar').addEventListener('click', e => {
  const chip = e.target.closest('[data-dst]');
  if (chip) {
    const st = chip.dataset.dst;
    if (docsStatuses.has(st)) docsStatuses.delete(st); else docsStatuses.add(st);
    ui.docsStatuses = [...docsStatuses]; saveUi();
    docsKey = ''; return renderDocs();
  }
  if (e.target.closest('[data-dst-clear]')) {
    docsStatuses.clear();
    ui.docsStatuses = []; saveUi();
    docsKey = ''; return renderDocs();
  }
  if (e.target.closest('[data-toggle-closed]')) {
    docsShowClosed = !docsShowClosed;
    ui.docsShowClosed = docsShowClosed; saveUi();
    docsKey = ''; return renderDocs();
  }
});
$('docs-search').addEventListener('input', e => {
  const v = e.target.value;
  $('docs-search-clear').hidden = !v;
  clearTimeout(docsSearchTimer);
  docsSearchTimer = setTimeout(() => { docsSearch = v; docsKey = ''; renderDocs(); }, 200);
});
$('docs-search-clear').addEventListener('click', () => {
  $('docs-search').value = '';
  $('docs-search-clear').hidden = true;
  clearTimeout(docsSearchTimer);
  docsSearch = ''; docsKey = ''; renderDocs();
  $('docs-search').focus();
});
$('docs-folder-tip').addEventListener('click', e => {
  if (!e.target.closest('#docs-tip-close')) return;
  ui.docsFolderTipSeen = true; saveUi();
  $('docs-folder-tip').hidden = true;
});
window.addEventListener('keydown', e => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!docsOn || !$('doc-page').hidden || !$('modal').hidden || !$('settings-modal').hidden) return;
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable)) return;
  e.preventDefault();
  $('docs-search').focus();
  $('docs-search').select();
});
$('docs-list').addEventListener('click', e => {
  if (e.target.closest('#docs-check-all')) {
    const chk = $('docs-check-all').checked;
    if (chk) docsShownNos.forEach(no => docsSelected.add(no));
    else docsShownNos.forEach(no => docsSelected.delete(no));
    docsKey = '';
    return renderDocs();
  }
  if (e.target.closest('[data-docs-reset]')) {
    docsSearch = ''; $('docs-search').value = ''; $('docs-search-clear').hidden = true;
    docsStatuses.clear(); ui.docsStatuses = []; saveUi();
    docsKey = ''; return renderDocs();
  }
  if (e.target.closest('[data-toggle-closed]') && !e.target.closest('#docs-status-bar')) {
    docsShowClosed = !docsShowClosed; ui.docsShowClosed = docsShowClosed; saveUi();
    docsKey = ''; return renderDocs();
  }
  if (e.target.closest('[data-dnew]')) return newDoc();
  if (e.target.closest('[data-withdrawn]')) return withdrawnModal();
  const c = e.target.closest('[data-doc]');
  if (!c) return;
  if (docsSelectMode) {
    const no = Number(c.dataset.doc);
    const chk = e.target.closest('[data-dchk]');
    if (chk ? chk.checked : !docsSelected.has(no)) docsSelected.add(no); else docsSelected.delete(no);
    docsKey = '';
    return renderDocs();
  }
  openDoc(c.dataset.doc);
});

// 마크다운(docInline, mdHtml)은 02-render.js 공용 함수를 쓴다.
// 결재선의 단계들: 지정한 결재선이 있으면 그 직급만, 없으면 높은 직급 모두 + 대표
function routeSteps(route, start, has) {
  const s = rankLv(start);
  if (route && route.length) return route.filter(r => rankLv(r) > s && (r === OWNER_RANK || has.has(r)));
  return rankIds().filter(r => rankLv(r) > s && has.has(r)).concat(OWNER_RANK);
}
function routeLabel(route) {
  if (!route || !route.length) return '직급 순서대로 대표까지';
  const last = route[route.length - 1];
  return route.length === 1 && last === OWNER_RANK ? '대표에게 바로' : `${route.map(rankName).join(' › ')}${last === OWNER_RANK ? '' : '에서 끝'}`;
}
// 편집할 때 결재선 고르기: 직급 칩을 켜고 끈다. 모두 끄면 자동.
function routePicker(route) {
  const on = new Set(route || []);
  return `<span class="route-pick" id="df-route">${[...rankIds().slice(1), OWNER_RANK].map(r => `<button type="button" data-rk="${r}" class="${on.has(r) ? 'on' : ''}">${esc(rankName(r))}</button>`).join('')}
    <small class="muted" id="df-route-label">${esc(routeLabel(route))}</small></span>`;
}
const pickedRoute = () => [...document.querySelectorAll('#df-route [data-rk].on')].map(b => Number(b.dataset.rk));
// 결재 줄: 작성자 → 직급들 → 대표 (사람이 있는 직급만)
function chainHtml(x) {
  if (NO_APPROVAL.has(x.status)) return '<span class="muted">결재 없음</span>';
  const has = new Set(docsData.members.map(m => m.rank));
  const ranks = [x.author !== 'me' && docMemberLook(x.author).rank, x.assignee && docMemberLook(x.assignee).rank].filter(Boolean);
  const start = ranks.sort((a, b) => rankLv(b) - rankLv(a))[0] || 0;
  const steps = routeSteps(x.route, start, has);
  const cur = x.status === '검토 중' ? rankLv(x.stage) : x.status === '완료' ? 1e7 : 0;
  const who = x.stageWho && x.reviewers && x.reviewers.length ? ` (${x.reviewers[0]})` : '';
  return `<span class="chain"><span class="done">${esc(x.authorName)}</span>${steps.map(r => `<em>›</em><span class="${rankLv(r) === cur ? 'now' : cur > rankLv(r) ? 'done' : ''}">${r === OWNER_RANK ? CROWN : ''}${esc(rankName(r))}${rankLv(r) === cur ? esc(who) : ''}</span>`).join('')}</span>`;
}
function memberOptions(sel) {
  return `<option value="">비어 있음</option>` + docsData.members.map(m => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)} (${esc(m.label || rankName(m.rank))})</option>`).join('');
}
function showDocPage(on) {
  $('docs').classList.toggle('page', on);
  $('docs-list').hidden = on;
  $('doc-page').hidden = !on;
  if (!on) { openDocNo = null; docEditing = false; docsKey = ''; renderDocs(); }
  $('docs').scrollTop = 0;
}
async function openDoc(no, { editing = false } = {}) {
  if (!docsOn) openDocs();
  const res = await fetch(`/api/docs/${no}`);
  const data = await res.json().catch(() => ({}));
  if (!data.doc) return toast(data.error || '문서를 찾지 못했어요', true);
  if (!docsData) { const r = await fetch('/api/docs'); docsData = await r.json(); }
  openDocNo = data.doc.no;
  openDocAt = data.doc.updatedAt;
  docEditing = editing;
  drawDoc(data.doc);
  showDocPage(true);
}
// 대표(방 주인)면 이름 옆 왕관
const crownIf = id => (id === 'me' ? ownerBadge() : '');
function whoIcon(id, name) {
  if (id === 'me') return myAvatar(' title="나"');
  return roleIcon({ ...docMemberLook(id), name });
}
function drawDoc(x) {
  const ed = docEditing;
  const review = x.status === '검토 중';
  const canSubmit = ['시작 전', '진행 중', '보류'].includes(x.status) && (x.author !== 'me' || x.assignee);
  const crumb = `<div class="crumb"><button type="button" data-dact="back">문서함</button><span>/</span><span>${esc(x.title)}</span>
    <span class="acts">${ed ? '<button type="button" class="ghost" data-dact="view">취소</button><button type="button" class="primary" data-dact="save">저장</button>'
      : `${canSubmit ? '<button type="button" class="ghost" data-dact="submit">검토 올리기</button>' : ''}<button type="button" class="ghost" data-dact="edit">편집</button><button type="button" class="ghost rank-del-btn" data-dact="delete">삭제</button>`}</span></div>`;
  const props = `<dl class="props">
    <dt>상태</dt><dd>${ed ? `<select id="df-status">${docsData.statuses.map(k => `<option ${k === x.status ? 'selected' : ''}>${k}</option>`).join('')}</select>` : stPill(x.status)}</dd>
    <dt>결재</dt><dd id="df-route-cell">${ed ? (NO_APPROVAL.has(x.status) ? '<span class="muted">결재 없음</span>' : routePicker(x.route)) : chainHtml(x)}</dd>
    <dt>작성</dt><dd>${whoIcon(x.author, x.authorName)} ${esc(x.authorName)}${x.author === 'me' ? ownerBadge() : ''}</dd>
    <dt>담당</dt><dd>${ed ? `<select id="df-assignee">${memberOptions(x.assignee || (x.author !== 'me' ? x.author : null))}</select>` : (x.assigneeName ? `${whoIcon(x.assignee, x.assigneeName)} ${esc(x.assigneeName)}${crownIf(x.assignee)}` : x.author !== 'me' ? `${whoIcon(x.author, x.authorName)} ${esc(x.authorName)}` : '<span class="muted">비어 있음</span>')}</dd>
    <dt>폴더</dt><dd>${ed ? `<select id="df-kind">${docsData.kinds.map(k => `<option ${k === x.kind ? 'selected' : ''}>${k}</option>`).join('')}</select>` : `<span class="st">${esc(x.kind)}</span>`}</dd>
    ${x.source ? `<dt>원글</dt><dd><button type="button" class="doc-link" data-dact="source">#${x.source.no} 대화 글로 가기</button></dd>` : ''}
    ${x.team ? `<dt>팀</dt><dd><span class="st">${esc(x.team)}</span></dd>` : ''}
    ${x.roomName ? `<dt>방</dt><dd>${esc(x.roomName)}</dd>` : ''}
    <dt>수정</dt><dd class="muted">${esc(ago(x.updatedAt))}</dd>
  </dl>`;
  const delReq = x.deleteRequest && !ed ? `<div class="decide del"><span>${esc(x.deleteRequest.whoName)}이(가) 삭제를 요청했어요${x.deleteRequest.reason ? `: ${esc(x.deleteRequest.reason)}` : ''}</span>
    <button type="button" class="ghost" data-dact="delete-reject">거절</button><button type="button" class="danger-btn" data-dact="delete-approve">삭제 승인</button></div>` : '';
  const decide = review && !ed ? `<div class="decide"><span>${x.stage === OWNER_RANK ? '내가 확인할 차례예요.' : `지금 ${esc(x.reviewers.join(', ') || x.stageName)} 검토 중이에요. 바로 결정해도 돼요.`}</span>
    ${x.stalled ? '<button type="button" class="ghost" data-dact="skip" title="30분 넘게 답이 없어요. 다음 결재자에게 넘겨요">다음 결재자에게</button>' : ''}<button type="button" class="ghost" data-dact="reject">기각</button><button type="button" class="ghost" data-dact="changes">수정 요청</button><button type="button" class="primary" data-dact="approve">승인</button></div>`
    : x.status === '기각' && !ed ? `<div class="decide rejected"><span>기각된 문서예요${(() => { const c = [...x.comments].reverse().find(k => k.kind === 'feedback' && /^기각 사유:/.test(k.text)); return c ? ` · ${esc(c.whoName)}: ${esc(c.text.replace(/^기각 사유:\s*/, ''))}` : ''; })()}</span>
    <button type="button" class="ghost" data-dact="reopen">다시 진행</button></div>` : '';
  $('doc-page').innerHTML = crumb
    + (ed ? `<input class="ptitle" id="df-title" value="${esc(x.title)}" placeholder="제목 없음">` : `<h1 class="ptitle">${esc(x.title)}</h1>`)
    + props + delReq + decide + '<hr>'
    + (ed ? `<textarea class="pedit" id="df-body" placeholder="내용을 써요. # 제목, - 목록, **굵게**를 쓸 수 있어요.">${esc(x.body || '')}</textarea>` : `<div class="pbody">${mdHtml(x.body)}</div>`)
    + (ed ? '' : `<div class="psec">댓글 ${x.comments.length || ''}</div>
      ${x.comments.map(c => `<div class="pcmt ${c.kind === 'feedback' ? 'fb' : ''}">${whoIcon(c.who, c.whoName)}<div><b>${esc(c.whoName)}</b>${crownIf(c.who)}<small>${c.kind === 'feedback' ? '수정 요청 · ' : c.kind === 'approval' ? '승인 · ' : ''}${esc(ago(c.at))}</small><div class="tx">${withBlocks(c.text, t => docInline(esc(t)))}</div></div></div>`).join('')}
      <div class="pfoot"><div class="dc-wrap"><textarea id="dc-text" placeholder="댓글이나 지시를 남겨요. @로 멤버를 부를 수 있어요."></textarea><div class="mention-pop" id="dc-pop" hidden></div></div>
        <div class="row"><button type="button" class="primary" data-dact="comment">댓글 남기기</button></div></div>
      <div class="psec">기록</div>
      <ul class="phist">${x.history.slice().reverse().map(h => `<li>${whoIcon(h.who, h.whoName)}<span><b>${esc(h.whoName)}</b>${crownIf(h.who)} ${esc(h.action)}${h.note ? `<span class="hn">${esc(h.note)}</span>` : ''}</span><small>${esc(ago(h.at))}</small></li>`).join('')}</ul>`);
  if ($('dc-text')) attachHL($('dc-text'), docNameCheck);
}
// 문서 댓글칸 @ 확인: 문서함 멤버 이름·원래 이름
const docNameCheck = t => {
  if (!docsData || !docsData.members) return null;
  if (['나', '모두', '대표'].some(n => nameHit(t, n))) return true;
  return docsData.members.some(x => [x.name, ...(x.aliases || [])].some(n => nameHit(t, n)));
};
async function docAct(no, act, body) {
  const res = await postJson(`/api/docs/${no}/${act}`, body);
  if (res.error) { toast(res.error, true); return null; }
  docsKey = ''; hashDocs.at = 0; refresh();
  return res.doc;
}
function newDoc() {
  openDocNo = null; docEditing = true;
  $('doc-page').innerHTML = `<div class="crumb"><button type="button" data-dact="back">문서함</button><span>/</span><span>새 문서</span>
    <span class="acts"><button type="button" class="ghost" data-dact="back">취소</button><button type="button" class="primary" data-dact="new-save">만들기</button></span></div>
    <input class="ptitle" id="df-title" placeholder="제목 없음">
    <dl class="props">
      <dt>상태</dt><dd><select id="df-status">${['시작 전', '진행 중', '공유', '참고', '안건'].map(k => `<option>${k}</option>`).join('')}</select></dd>
      <dt>담당</dt><dd><select id="df-assignee">${memberOptions(null)}</select></dd>
      <dt>폴더</dt><dd><select id="df-kind">${docsData.kinds.map(k => `<option ${k === (docsFolder || '일반') ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></dd>
      <dt>결재</dt><dd id="df-route-cell">${routePicker(null)}</dd>
    </dl><hr>
    <textarea class="pedit" id="df-body" placeholder="내용이나 지시를 써요. 담당 AI를 고르면 이걸 지시로 보고 문서를 써서 결재로 올려요."></textarea>`;
  showDocPage(true);
  $('df-title').focus();
}
// @부르기 자동완성 (문서 댓글칸)
const dcPop = { items: [], index: 0, start: -1 };
function dcMentionUpdate() {
  const ta = $('dc-text'); const pop = $('dc-pop');
  if (!ta || !pop || !docsData) return;
  const before = ta.value.slice(0, ta.selectionStart);
  // 대화창과 같은 자동완성: 맨 앞 ! (답할 곳) · 맨 앞 / (할일·마감·승인) · # (글·문서 번호) · @ (멤버)
  const bm = before.match(/(^|\s)!([^\s!]*(?: D?\d*)?)$/);
  const cm = before.match(/^(\s*(?:@[^\s@]+\s+)*)\/([^\s/]*)$/);
  const hm = before.match(/(^|\s)#([^\s#]*)$/);
  const m = before.match(/(^|\s)@([가-힣A-Za-z0-9_]*)$/);
  if (bm || cm || hm) {
    if (bm || hm) loadHashDocs().then(got => { if (got) dcMentionUpdate(); });
    dcPop.items = bm ? bangCandidates(bm[2]).filter(c => ['!대화창', '!문서', '!공유', '!참고', '!안건'].includes(c.name) || /^![^문회댓대]/.test(c.name))
      : cm ? COMMANDS.filter(c => DOC_CMDS.includes(c.name) && (!cm[2] || c.name.startsWith(cm[2]))).map(c => ({ ...c, kind: 'cmd', mark: '/', name: '/' + c.name }))
      : hashCandidates(hm[2]);
    dcPop.start = bm ? before.length - bm[2].length - 1 : cm ? cm[1].length : before.length - hm[2].length - 1;
  } else if (m) {
    const q = m[2].toLowerCase();
    dcPop.items = docsData.members.filter(x => [x.name, ...(x.aliases || [])].some(n => n.toLowerCase().includes(q))).sort((a, b) => rankLv(b.rank) - rankLv(a.rank)).slice(0, 8);
    dcPop.start = before.length - m[2].length - 1;
  } else { pop.hidden = true; dcPop.start = -1; return; }
  if (!dcPop.items.length) { pop.hidden = true; return; }
  dcPop.index = Math.min(dcPop.index, dcPop.items.length - 1);
  pop.innerHTML = dcPop.items.map((x, i) => `<div class="opt ${i === dcPop.index ? 'sel' : ''}" data-i="${i}">${x.kind ? `<span class="all-mark k-${x.kind}">${esc(x.mark)}</span>` : roleIcon(x)}<div><div>${esc(x.name)}</div><small>${x.kind ? esc(x.sub) : `${esc(x.label || rankName(x.rank))}${x.native ? ' · 내 맥' : ''}`}</small></div></div>`).join('');
  pop.hidden = false;
}
function dcMentionPick(i) {
  const ta = $('dc-text'); const x = dcPop.items[i];
  if (!ta || !x || dcPop.start < 0) return;
  const end = ta.selectionStart;
  const tag = x.kind === 'cmd' || x.kind === 'bang' ? x.fill : x.kind === 'hash' ? x.ins + ' ' : '@' + x.name + ' ';
  ta.value = ta.value.slice(0, dcPop.start) + tag + ta.value.slice(end);
  const pos = dcPop.start + tag.length;
  ta.setSelectionRange(pos, pos); ta.focus();
  $('dc-pop').hidden = true; dcPop.start = -1;
}
$('doc-page').addEventListener('change', e => {
  if (e.target.id === 'df-status' && $('df-route-cell')) {
    const st = e.target.value;
    $('df-route-cell').innerHTML = NO_APPROVAL.has(st) ? '<span class="muted">결재 없음</span>' : routePicker(null);
  }
});
$('doc-page').addEventListener('input', e => { if (e.target.id === 'dc-text') { dcPop.index = 0; dcMentionUpdate(); } });
$('doc-page').addEventListener('keydown', e => {
  if (e.target.id !== 'dc-text' || $('dc-pop').hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); dcPop.index = (dcPop.index + (e.key === 'ArrowDown' ? 1 : dcPop.items.length - 1)) % dcPop.items.length; dcMentionUpdate(); }
  else if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) { e.preventDefault(); dcMentionPick(dcPop.index); }
  else if (e.key === 'Escape') { e.stopPropagation(); $('dc-pop').hidden = true; }
});
$('doc-page').addEventListener('mousedown', e => {
  const o = e.target.closest('#dc-pop .opt');
  if (o) { e.preventDefault(); dcMentionPick(Number(o.dataset.i)); }
});
$('doc-page').addEventListener('click', async e => {
  const rk = e.target.closest('#df-route [data-rk]');
  if (rk) { rk.classList.toggle('on'); $('df-route-label').textContent = routeLabel(pickedRoute()); return; }
  const b = e.target.closest('[data-dact]');
  if (!b) return;
  const act = b.dataset.dact;
  const no = openDocNo;
  const note = () => ($('dc-text') ? $('dc-text').value.trim() : '');
  if (act === 'back') return showDocPage(false);
  if (act === 'source') {
    const r = await fetch(`/api/docs/${no}`).then(x => x.json()).catch(() => ({}));
    const src = r.doc && r.doc.source;
    if (!src) return;
    switchRoom(src.room);
    const wait = (n = 0) => (room && room.id === src.room && document.querySelector(`[data-mid="${src.msgId}"]`) ? jumpTo(src.msgId) : n < 30 && setTimeout(() => wait(n + 1), 100));
    return wait();
  }
  if (act === 'view') return openDoc(no);
  if (act === 'edit') return openDoc(no, { editing: true });
  if (act === 'new-save') {
    const title = $('df-title').value.trim();
    if (!title) { $('df-title').focus(); return toast('제목을 적어 주세요', true); }
    const st = $('df-status') ? $('df-status').value : null;
    const assignee = $('df-assignee').value || null;
    const status = st && (NO_APPROVAL.has(st) || st !== '시작 전') ? st : (assignee ? '진행 중' : '시작 전');
    const res = await postJson('/api/docs', { title, body: $('df-body').value, kind: $('df-kind').value, assignee, status, route: NO_APPROVAL.has(status) ? null : pickedRoute() });
    if (res.error) return toast(res.error, true);
    toast(res.doc.assigneeName ? `${res.doc.assigneeName}에게 맡겼어요` : '문서를 만들었어요');
    docsKey = ''; hashDocs.at = 0; refresh();
    return openDoc(res.doc.no);
  }
  let doc = null;
  if (act === 'save') {
    const st = $('df-status').value;
    doc = await docAct(no, 'edit', { title: $('df-title').value.trim(), body: $('df-body').value, kind: $('df-kind').value, status: st, assignee: $('df-assignee').value || null, route: NO_APPROVAL.has(st) ? null : pickedRoute() });
    if (doc) { docEditing = false; toast('문서를 저장했어요'); }
  }
  else if (act === 'approve') { doc = await docAct(no, 'approve', { note: note() }); if (doc) toast('승인했어요'); }
  else if (act === 'changes') { return changesModal(no); }
  else if (act === 'reject') { return rejectModal(no); }
  else if (act === 'reopen') { doc = await docAct(no, 'reopen', {}); if (doc) toast('다시 진행으로 돌렸어요'); }
  else if (act === 'skip') { doc = await docAct(no, 'skip', {}); if (doc) toast('다음 결재자에게 넘겼어요'); }
  else if (act === 'submit') { doc = await docAct(no, 'submit', {}); if (doc) toast(`${doc.stageName} 검토로 올렸어요`); }
  else if (act === 'comment') {
    if (!note()) return;
    if (slashScan(note())) { const done = await docCommand(no, note()); if (done) $('dc-text').value = ''; return; }
    doc = await docAct(no, 'comment', { text: note() });
    if (doc) toast('댓글을 남겼어요');
  }
  else if (act === 'delete-approve') {
    if (await docAct(no, 'delete', {})) { showDocPage(false); toast('요청대로 문서를 지웠어요'); }
    return;
  }
  else if (act === 'delete-reject') { doc = await docAct(no, 'delete-reject', { note: note() }); if (doc) toast('삭제 요청을 거절했어요'); }
  else if (act === 'delete') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '정말 삭제'; return; }
    if (await docAct(no, 'delete', {})) { showDocPage(false); toast('문서를 지웠어요'); }
    return;
  }
  if (doc) { openDocAt = doc.updatedAt; drawDoc(doc); }
});
$('modal-box').addEventListener('change', async e => {
  const tm = e.target.closest('[data-team-id]');
  if (tm) {
    const res = await postJson('/api/roles', { id: tm.dataset.teamId, team: tm.value.trim() });
    if (res.error) { tm.value = tm.defaultValue; afterOrg(); return toast(res.error, true); }
    toast(tm.value.trim() ? `${tm.value.trim()}으로 정했어요` : '팀을 비웠어요');
    return afterOrg();
  }
  const sel = e.target.closest('[data-role-id]');
  if (!sel) return;
  const res = await postJson('/api/roles', { id: sel.dataset.roleId, rank: Number(sel.value) });
  if (res.error) { // 저장 못 했으면 고르기 전 값으로 되돌린다
    const was = [...sel.options].find(o => o.defaultSelected);
    if (was) sel.value = was.value;
    afterOrg();
    return toast(res.error, true);
  }
  toast('직급을 바꿨어요');
  afterOrg();
});
$('docs-new').addEventListener('click', async () => {
  if (!docsData) { const r = await fetch('/api/docs'); docsData = await r.json(); }
  if (!docsOn) openDocs();
  newDoc();
});

// 직급 목록: 높은 직급부터, 같은 직급이면 내 맥 AI 먼저. 아바타는 앱 아이콘으로 통일.
function roleIcon(m) {
  const n = (m.name || '').toLowerCase();
  const hit = APPS.find(a => a.name === m.name || a.aliases.includes(n));
  const key = m.app || nativeIcon(m.id) || (hit && hit.key);
  if (key) return `<img class="app-icon" src="/apps/${key}.png" alt="">`;
  return `<span class="char">${charSvg(m.look || { shape: 'circle', color: 'gray' })}</span>`;
}
// ── 조직: 2탭(팀·구성원 | 직급·팀 설정) + 읽기 카드 ──
const ORG_ICO = {
  chevUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
  chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  chevRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  arrowUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>',
  arrowDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>',
};
let orgTab = 'members';
const orgCollapsed = new Set();
let orgEditTeam = null;
let orgEditMember = null;
let orgEditRank = null;
let orgRankAdding = false;
let orgEditTeamSet = null;
let orgTeamAdding = false;

async function openRoles(reset = false) {
  if (reset) {
    orgTab = 'members';
    orgEditTeam = null;
    orgEditMember = null;
    orgEditRank = null;
    orgRankAdding = false;
    orgEditTeamSet = null;
    orgTeamAdding = false;
  }
  orgData = await (await fetch('/api/org')).json();
  drawRolesModal();
}

function drawRolesModal() {
  const data = orgData;
  if (!data) return;
  const teams = data.teams || [];
  const list = data.rankList || [];
  const top = list.length ? list[list.length - 1].id : null;
  const byRank = (a, b) => rankLv(b.rank) - rankLv(a.rank) || (b.native - a.native);
  const ms = data.members.slice().sort(byRank);
  const peers = m => data.members.filter(x => x.rank === m.rank && (x.team || '') === (m.team || ''));
  const directText = m => (m.directOver === true ? '· 지시(예외)' : m.directOver === false ? '· 지시제외' : m.direct ? '· 지시' : '');

  const dirSel = m => `<select data-direct-id="${m.id}" aria-label="${esc(m.name)} 지시 권한" title="! / 지시 권한">
      <option value="" ${m.directOver === null ? 'selected' : ''}>지시 ${list.find(r => r.id === m.rank && r.direct) ? '가능' : '불가'} (직급 기본)</option>
      <option value="1" ${m.directOver === true ? 'selected' : ''}>지시 가능 (개인)</option>
      <option value="0" ${m.directOver === false ? 'selected' : ''}>지시 불가 (개인)</option></select>`;

  const memberCard = (m, teamEditOn) => {
    const editing = teamEditOn || orgEditMember === m.id;
    const base = rankName(m.rank);
    const rankTxt = m.label && m.label !== base ? `${esc(m.label)} (${esc(base)})` : esc(base);
    const dirTxt = directText(m);
    const p = peers(m);
    const ord = p.length > 1 ? `<span class="org-ord"><button type="button" data-order-id="${m.id}" data-dir="up" title="검토 순서 앞으로" aria-label="${esc(m.name)} 검토 순서 앞으로">${ORG_ICO.arrowUp}</button><button type="button" data-order-id="${m.id}" data-dir="down" title="검토 순서 뒤로" aria-label="${esc(m.name)} 검토 순서 뒤로">${ORG_ICO.arrowDown}</button></span>` : '';
    return `<div class="org-card${editing ? ' editing' : ''}" data-org-member="${esc(m.id)}">
      <div class="org-card-main" tabindex="0" role="button" aria-expanded="${editing}">
        ${roleIcon(m)}
        <div class="org-card-text">
          <span class="org-name">${esc(m.name)}</span>
          <span class="org-meta muted">${rankTxt}${dirTxt ? ` ${dirTxt}` : ''}</span>
        </div>
        ${editing ? '<span class="org-editing-tag">편집 중</span>' : `<span class="org-card-pen" aria-hidden="true">${ICON.pen}</span>`}
      </div>
      ${editing ? `<div class="org-card-edit">
        <label class="org-edit-field"><span>직급</span><select data-role-id="${m.id}" aria-label="${esc(m.name)} 직급">${list.slice().reverse().map(r => `<option value="${r.id}" ${r.id === m.rank ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
        <label class="org-edit-field"><span>팀</span><select data-team-id="${m.id}" aria-label="${esc(m.name)} 팀"><option value="">팀 없음</option>${teams.map(t => `<option ${t === m.team ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <label class="org-edit-field"><span>지시</span>${dirSel(m)}</label>${ord ? `<div class="org-edit-field"><span>순서</span>${ord}</div>` : ''}
      </div>` : ''}
    </div>`;
  };

  const box = (key, title, items, sub = '') => {
    const collapsed = orgCollapsed.has(key);
    const editing = orgEditTeam === key;
    return `<section class="org-box">
      <div class="org-box-head">
        <button type="button" class="org-fold" data-org-fold="${esc(key)}" aria-expanded="${!collapsed}">${collapsed ? ORG_ICO.chevRight : ORG_ICO.chevDown} <b>${title}</b><small class="muted">${sub || `${items.length}명`}</small></button>
        ${items.length ? `<button type="button" class="ghost small round" data-org-team-edit="${esc(key)}">${editing ? '완료' : '수정'}</button>` : ''}
      </div>
      ${collapsed ? '' : `<div class="org-cards">${items.length ? items.map(m => memberCard(m, editing)).join('') : '<div class="w-empty">아직 없어요</div>'}</div>`}
    </section>`;
  };

  const heads = ms.filter(m => m.rank === top);
  const rest = ms.filter(m => m.rank !== top);

  const membersTabHtml = `<div class="org-chart">
      <section class="org-box org-top">
        <div class="org-box-head"><b>대표</b><small class="muted">방 주인</small></div>
        <div class="org-card readonly"><div class="org-card-main">${myAvatar()}<div class="org-card-text"><span class="org-name">${esc(myName())} ${ownerBadge()}</span><span class="org-meta muted">최상위 결재 · 지시</span></div></div></div>
      </section>
      ${top ? box('__top__', esc(rankName(top)), heads) : ''}
      ${teams.map(t => box(t, esc(t), rest.filter(m => m.team === t))).join('')}
      ${box('__none__', '팀 없음 (전사 공통)', rest.filter(m => !m.team || !teams.includes(m.team)), '어느 팀 문서든 검토')}
    </div>`;

  const rankRows = list.map((r, i, arr) => {
    const cnt = data.members.filter(m => m.rank === r.id).length;
    const editing = orgEditRank === r.id;
    return `<div class="rank-row-wrap">
      <div class="rank-row">
        <span class="rank-num muted">${i + 1}</span>
        <span class="rank-name">${esc(r.name)}</span>
        <span class="rank-cnt muted">${cnt}명${r.direct ? ' · 지시' : ''}</span>
        <span class="org-ord">
          <button type="button" data-rank-move="${r.id}" data-dir="down" ${i === 0 ? 'disabled' : ''} title="${i === 0 ? '가장 낮은 직급이에요' : '낮은 직급으로 이동'}" aria-label="${esc(r.name)} 위로">${ORG_ICO.chevUp}</button>
          <button type="button" data-rank-move="${r.id}" data-dir="up" ${i === arr.length - 1 ? 'disabled' : ''} title="${i === arr.length - 1 ? '가장 높은 직급이에요' : '높은 직급으로 이동'}" aria-label="${esc(r.name)} 아래로">${ORG_ICO.chevDown}</button>
        </span>
        <button type="button" class="ghost small round" data-rank-edit="${r.id}">${editing ? '닫기' : '수정'}</button>
      </div>
      ${editing ? `<div class="rank-edit-panel">
        <div class="rank-edit-row">
          <input class="org-rename" id="rank-rename-${r.id}" value="${esc(r.name)}" maxlength="8" aria-label="새 직급 이름">
          <button type="button" class="ghost small round" data-rank-save="${r.id}">저장</button>
          <label class="rank-direct"><input type="checkbox" data-rank-direct="${r.id}" ${r.direct ? 'checked' : ''}> 지시(! /) 가능</label>
        </div>
        ${list.length > 1 ? `<div class="rank-del-ask">
          <span class="muted">멤버·문서를</span>
          <select id="rank-del-to-${r.id}">${list.filter(x => x.id !== r.id).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
          <span class="muted">로 옮기고</span>
          <button type="button" class="ghost small round rank-del-btn" data-rank-del-ok="${r.id}">지우기</button>
        </div>` : ''}
      </div>` : ''}
    </div>`;
  }).join('');

  const teamRows = teams.map(t => {
    const cnt = data.members.filter(m => m.team === t).length;
    const editing = orgEditTeamSet === t;
    const customLabels = Object.keys((data.rankLabels || {})[t] || {}).length;
    return `<div class="rank-row-wrap">
      <div class="rank-row team-row">
        <span class="rank-name">${esc(t)}</span>
        <span class="rank-cnt muted">${cnt}명${customLabels ? ` · 호칭 ${customLabels}` : ''}</span>
        <button type="button" class="ghost small round" data-team-edit="${esc(t)}">${editing ? '닫기' : '수정'}</button>
      </div>
      ${editing ? `<div class="rank-edit-panel">
        <div class="rank-edit-row">
          <input class="org-rename" data-team-rename-input="${esc(t)}" value="${esc(t)}" maxlength="12" aria-label="새 팀 이름">
          <button type="button" class="ghost small round" data-team-save="${esc(t)}">저장</button>
        </div>
        <div class="team-labels-edit">
          <small class="muted">이 팀에서 부르는 직급 호칭 (비우면 기본 이름, 타 직급·대표 이름 불가)</small>
          <div class="team-label-list">
            ${list.map(r => `<label class="team-label-item"><span>${esc(r.name)}</span><input data-label-team="${esc(t)}" data-label-rank="${r.id}" value="${esc(((data.rankLabels || {})[t] || {})[r.id] || '')}" placeholder="${esc(r.name)}" maxlength="8" aria-label="${esc(t)} ${esc(r.name)} 호칭"></label>`).join('')}
          </div>
        </div>
        <div class="rank-del-ask">
          <span class="muted">지우면 소속 멤버는 '팀 없음'으로 옮겨져요</span>
          <button type="button" class="ghost small round rank-del-btn" data-team-remove="${esc(t)}">지우기</button>
        </div>
      </div>` : ''}
    </div>`;
  }).join('');

  const settingsTabHtml = `<div class="org-settings">
      <div class="org-ranks">
        <div class="org-sec-head">
          <div><span class="org-label">직급</span><small class="muted">1부터 낮음 → 높음 · 대표는 늘 맨 위</small></div>
          <button type="button" class="ghost small round" id="rank-add-toggle">${orgRankAdding ? '닫기' : '+ 추가'}</button>
        </div>
        ${data.reviewCount ? `<p class="muted org-note">검토 중인 문서 ${data.reviewCount}건이 있어요. 직급 순서를 바꾸면 남은 결재선도 새 순서로 맞춰져요.</p>` : ''}
        ${orgRankAdding ? `<form class="org-add" id="rank-add"><input id="rank-add-name" placeholder="새 직급 이름" maxlength="8" title="맨 아래 직급 바로 위에 생겨요"><button type="submit" class="primary small round">추가</button></form>` : ''}
        ${rankRows}
      </div>
      <div class="org-ranks">
        <div class="org-sec-head">
          <div><span class="org-label">팀</span><small class="muted">이름 · 팀별 직급 호칭</small></div>
          <button type="button" class="ghost small round" id="team-add-toggle">${orgTeamAdding ? '닫기' : '+ 추가'}</button>
        </div>
        ${orgTeamAdding ? `<form class="org-add" id="org-add"><input id="org-add-name" placeholder="새 팀 이름" maxlength="12"><button type="submit" class="primary small round">추가</button></form>` : ''}
        ${teamRows || (!orgTeamAdding ? '<div class="w-empty">아직 팀이 없어요</div>' : '')}
      </div>
    </div>`;

  openModal(`<h4>조직</h4>
    <div class="org-tabs" role="tablist">
      <button type="button" role="tab" data-org-tab="members" class="${orgTab === 'members' ? 'on' : ''}" aria-selected="${orgTab === 'members'}">팀·구성원 (${data.members.length + 1})</button>
      <button type="button" role="tab" data-org-tab="settings" class="${orgTab === 'settings' ? 'on' : ''}" aria-selected="${orgTab === 'settings'}">직급·팀 설정</button>
    </div>
    ${orgTab === 'members' ? membersTabHtml : settingsTabHtml}
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">닫기</button></div>`, { wide: true });

  const orgAdd = $('org-add');
  if (orgAdd) {
    $('org-add-name').focus();
    orgAdd.addEventListener('submit', async e => {
      e.preventDefault();
      const name = $('org-add-name').value.trim();
      const res = await postJson('/api/org', { op: 'add', name });
      if (res.error) return toast(res.error, true);
      orgTeamAdding = false;
      toast(`${name} 팀을 만들었어요`); afterOrg();
    });
  }
  const rankAdd = $('rank-add');
  if (rankAdd) {
    $('rank-add-name').focus();
    rankAdd.addEventListener('submit', async e => {
      e.preventDefault();
      const name = $('rank-add-name').value.trim();
      if (await rankOp({ op: 'add', name })) {
        orgRankAdding = false;
        toast(`${name} 직급을 맨 아래 직급 바로 위에 만들었어요`);
      }
    });
  }
}

async function rankOp(body) {
  const res = await postJson('/api/ranks', body);
  if (res.error) { toast(res.error, true); afterOrg(); return false; }
  await afterOrg();
  return res;
}

// 조직 2탭 · 접기 · 편집 · 직급 설정
$('modal-box').addEventListener('click', async e => {
  const tab = e.target.closest('[data-org-tab]');
  if (tab) { orgTab = tab.dataset.orgTab; return drawRolesModal(); }
  const fold = e.target.closest('[data-org-fold]');
  if (fold) {
    const k = fold.dataset.orgFold;
    if (orgCollapsed.has(k)) orgCollapsed.delete(k); else orgCollapsed.add(k);
    return drawRolesModal();
  }
  const tedit = e.target.closest('[data-org-team-edit]');
  if (tedit) {
    const k = tedit.dataset.orgTeamEdit;
    orgEditTeam = orgEditTeam === k ? null : k;
    orgCollapsed.delete(k);
    return drawRolesModal();
  }
  const mcard = e.target.closest('[data-org-member]');
  if (mcard && !e.target.closest('select, button, input, label, .org-card-edit')) {
    const id = mcard.dataset.orgMember;
    orgEditMember = orgEditMember === id ? null : id;
    return drawRolesModal();
  }
  if (e.target.closest('#rank-add-toggle')) { orgRankAdding = !orgRankAdding; return drawRolesModal(); }
  if (e.target.closest('#team-add-toggle')) { orgTeamAdding = !orgTeamAdding; return drawRolesModal(); }
  const tset = e.target.closest('[data-team-edit]');
  if (tset) {
    const t = tset.dataset.teamEdit;
    orgEditTeamSet = orgEditTeamSet === t ? null : t;
    return drawRolesModal();
  }
  const redit = e.target.closest('[data-rank-edit]');
  if (redit) {
    const id = Number(redit.dataset.rankEdit);
    orgEditRank = orgEditRank === id ? null : id;
    return drawRolesModal();
  }
  const rsave = e.target.closest('[data-rank-save]');
  if (rsave) {
    const id = Number(rsave.dataset.rankSave);
    const inp = $(`rank-rename-${id}`);
    const name = inp ? inp.value.trim() : '';
    if (!name) return toast('직급 이름을 적어 주세요', true);
    if (await rankOp({ op: 'rename', id, name })) toast(`${name}(으)로 바꿨어요`);
    return;
  }
  const rdel = e.target.closest('[data-rank-del-ok]');
  if (rdel) {
    if (rdel.dataset.sure !== '1') { rdel.dataset.sure = '1'; rdel.textContent = '정말 지우기'; return; }
    const id = Number(rdel.dataset.rankDelOk);
    const to = $(`rank-del-to-${id}`);
    if (to && await rankOp({ op: 'remove', id, to: Number(to.value) })) { orgEditRank = null; toast('직급을 지웠어요'); }
    return;
  }
  const mv = e.target.closest('[data-rank-move]');
  if (mv) {
    const res = await rankOp({ op: 'move', id: Number(mv.dataset.rankMove), dir: mv.dataset.dir });
    if (res && res.reviewCount) toast(`검토 중인 문서 ${res.reviewCount}건의 결재선을 새 순서에 맞췄어요`);
    return;
  }
  const od = e.target.closest('[data-order-id]');
  if (od) { const res = await postJson('/api/roles', { id: od.dataset.orderId, order: od.dataset.dir }); if (res.error) return toast(res.error, true); await afterOrg(); return toast('검토 순서를 바꿨어요'); }
});
$('modal-box').addEventListener('keydown', async e => {
  const mcard = e.target.closest('[data-org-member]');
  if (mcard && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('select, button, input, label, .org-card-edit')) {
    e.preventDefault();
    const id = mcard.dataset.orgMember;
    orgEditMember = orgEditMember === id ? null : id;
    return drawRolesModal();
  }
  const tinp = e.target.closest('[data-team-rename-input]');
  if (tinp && e.key === 'Enter' && !e.isComposing) {
    const from = tinp.dataset.teamRenameInput;
    const name = tinp.value.trim();
    if (!name || name === from) return;
    const res = await postJson('/api/org', { op: 'rename', from, name });
    if (res.error) return toast(res.error, true);
    orgEditTeamSet = name;
    toast(`${from} → ${name}`); return afterOrg();
  }
  const inp = e.target.closest('[id^="rank-rename-"]');
  if (!inp || e.key !== 'Enter' || e.isComposing) return;
  const id = Number(inp.id.replace('rank-rename-', ''));
  const name = inp.value.trim();
  if (!name) return toast('직급 이름을 적어 주세요', true);
  if (await rankOp({ op: 'rename', id, name })) toast(`${name}(으)로 바꿨어요`);
});
$('modal-box').addEventListener('change', async e => {
  const rd = e.target.closest('[data-rank-direct]');
  if (rd) { if (await rankOp({ op: 'direct', id: Number(rd.dataset.rankDirect), value: rd.checked })) toast(rd.checked ? '지시 권한을 켰어요' : '지시 권한을 껐어요'); return; }
  const lb = e.target.closest('[data-label-team]');
  if (lb) { if (await rankOp({ op: 'label', team: lb.dataset.labelTeam, id: Number(lb.dataset.labelRank), name: lb.value.trim() })) toast(lb.value.trim() ? `${lb.dataset.labelTeam}: ${lb.value.trim()}` : '기본 이름으로 돌렸어요'); return; }
  const dr = e.target.closest('[data-direct-id]');
  if (dr) {
    const res = await postJson('/api/roles', { id: dr.dataset.directId, direct: dr.value === '' ? null : dr.value === '1' });
    if (res.error) toast(res.error, true); else toast('지시 권한을 바꿨어요');
    return afterOrg();
  }
});
async function afterOrg() { docsKey = ''; friendsKey = ''; if (typeof refresh === 'function') refresh(); await openRoles(); }
$('modal-box').addEventListener('click', async e => {
  const tsave = e.target.closest('[data-team-save]');
  if (tsave) {
    const from = tsave.dataset.teamSave;
    const inp = [...$('modal-box').querySelectorAll('[data-team-rename-input]')].find(x => x.dataset.teamRenameInput === from);
    const name = inp ? inp.value.trim() : '';
    if (!name) return toast('팀 이름을 적어 주세요', true);
    if (name === from) { orgEditTeamSet = null; return drawRolesModal(); }
    const res = await postJson('/api/org', { op: 'rename', from, name });
    if (res.error) return toast(res.error, true);
    orgEditTeamSet = name;
    toast(`${from} → ${name}`); return afterOrg();
  }
  const rm = e.target.closest('[data-team-remove]');
  if (rm) {
    const name = rm.dataset.teamRemove;
    if (rm.dataset.sure !== '1') { rm.dataset.sure = '1'; rm.textContent = '정말 지우기'; return; }
    const res = await postJson('/api/org', { op: 'remove', name });
    if (res.error) return toast(res.error, true);
    orgEditTeamSet = null;
    toast(`${name} 팀을 지웠어요. 소속 멤버는 '팀 없음'이 됐어요`); return afterOrg();
  }
});
$('org-row').addEventListener('click', () => { setRooms(false); openRoles(true); });
$('rail-org').addEventListener('click', () => openRoles(true));

$('rooms').addEventListener('click', e => {
  const more = e.target.closest('[data-room-more]');
  if (more) { e.stopPropagation(); return roomMenu(more.dataset.roomMore); }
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

// 회수된 문서: AI가 "[문서 회수 D번호]"로 내린 문서. 대표만 되살릴 수 있다
function withdrawnModal() {
  const list = docsData.withdrawn || [];
  openModal(`<h4>회수된 문서</h4><p class="muted" style="font-size:13px">쓴 AI가 아무도 보기 전에 내린 문서예요. 되살리면 문서함에 다시 보여요.</p>
    <div class="w-list">${list.map(d => `<div class="wd-row"><span><b>D${d.no} ${esc(d.title)}</b><small class="muted"> · ${esc(d.authorName)} · ${esc(ago(d.at))}</small></span><button type="button" class="ghost small round" data-restore="${d.no}">되살리기</button></div>`).join('') || '<div class="w-empty">없어요</div>'}</div>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">닫기</button></div>`);
  $('modal-box').querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', async () => {
    const res = await postJson(`/api/docs/${b.dataset.restore}/restore`, {});
    if (res.error) return toast(res.error, true);
    toast(`D${b.dataset.restore}을(를) 되살렸어요`);
    closeModal(); docsData = null; hashDocs.at = 0; openDocs();
  }));
}

// 기각·수정 요청: 창에서 사유를 받는다 (댓글 칸과 섞이지 않게). 적은 내용은 문서 댓글로 남는다
function reasonModal({ title, lead, placeholder, okLabel, okClass, act, done }) {
  openModal(`<h4>${esc(title)}</h4>
    <p class="muted" style="font-size:13px">${esc(lead)}</p>
    <textarea id="reason-text" class="reason-text" rows="4" maxlength="1000" placeholder="${esc(placeholder)}"></textarea>
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="${esc(okClass)}" id="reason-ok" disabled>${esc(okLabel)}</button></div>`);
  const box = $('reason-text'), ok = $('reason-ok');
  box.focus();
  box.addEventListener('input', () => { ok.disabled = !box.value.trim(); });
  box.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey) && !ok.disabled) ok.click(); });
  ok.addEventListener('click', async () => {
    ok.disabled = true;
    const doc = await docAct(act.no, act.name, { note: box.value.trim() });
    if (!doc) { ok.disabled = false; return; }
    closeModal();
    toast(done);
    openDocAt = doc.updatedAt; drawDoc(doc);
  });
}
function rejectModal(no) {
  reasonModal({ title: `D${no} 기각`, lead: '기각하면 이 문서는 닫히고 다시 제출할 수 없어요. 나중에 [다시 진행]으로 되살릴 수 있어요.',
    placeholder: '기각 사유 (꼭 적어 주세요)', okLabel: '기각하기', okClass: 'danger-btn', act: { no, name: 'reject' }, done: '기각했어요' });
}
function changesModal(no) {
  reasonModal({ title: `D${no} 수정 요청`, lead: '문서가 담당자에게 돌아가고, 적은 내용이 담당자에게 전달돼요.',
    placeholder: '무엇을 고쳐야 하는지 (꼭 적어 주세요)', okLabel: '수정 요청', okClass: 'primary', act: { no, name: 'changes' }, done: '수정을 요청했어요' });
}

// 폴더 고르기·추가·이름 바꾸기·지우기 (대표만. AI는 폴더를 못 만든다)
async function folderOp(body, okMsg) {
  const res = await postJson('/api/docs/folders', body);
  if (res.error) { toast(res.error, true); return false; }
  toast(okMsg); docsKey = ''; hashDocs.at = 0; refresh();
  return true;
}
$('docs-folders').addEventListener('click', e => {
  const f = e.target.closest('[data-folder]');
  if (f) { docsFolder = f.dataset.folder; docsFilter = 'all'; docsKey = ''; return renderDocs(); }
  const rn = e.target.closest('[data-folder-rename]');
  if (rn) {
    const from = rn.dataset.folderRename;
    const row = rn.closest('.df-row');
    row.innerHTML = `<input class="df-rename" value="${esc(from)}" maxlength="10" aria-label="새 폴더 이름">`;
    const inp = row.querySelector('input');
    inp.focus(); inp.select();
    inp.addEventListener('keydown', async ev => {
      if (ev.key === 'Escape') return inp.blur();
      if (ev.key !== 'Enter' || ev.isComposing) return;
      const to = inp.value.trim();
      if (!to || to === from) return inp.blur();
      if (await folderOp({ op: 'rename', name: from, to }, `${from} → ${to}`) && docsFolder === from) docsFolder = to;
      inp.blur();
    });
    inp.addEventListener('blur', () => { docsKey = ''; setTimeout(renderDocs, 150); });
    return;
  }
  const rm = e.target.closest('[data-folder-remove]');
  if (rm) {
    const name = rm.dataset.folderRemove;
    if (rm.dataset.sure !== '1') { rm.dataset.sure = '1'; rm.textContent = '지우기?'; return; }
    folderOp({ op: 'remove', name }, `${name} 폴더를 지웠어요. 들어 있던 문서는 '일반'으로 옮겼어요`);
  }
});
$('docs-folders').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('df-add-name').value.trim();
  if (name) folderOp({ op: 'add', name }, `${name} 폴더를 만들었어요`);
});

// 문서 댓글의 / 명령: /할일 · /마감 · /승인 (그 문서의 방에서)
const DOC_CMDS = ['할일', '마감', '승인'];
async function docCommand(no, text) {
  // 맨 앞 @이름들 뒤의 명령도 받는다 ("@GPT /마감 20 의견 주세요" → "/마감 20 @GPT 의견 주세요")
  const m = text.match(/^((?:@[^\s@]+\s+)*)\/([가-힣A-Za-z]+)(?:[ \t]+([\s\S]*))?$/);
  const name = m && m[2];
  const lead = m ? m[1].trim() : '';
  const rest0 = ((m && m[3]) || '').trim();
  const rest = !lead ? rest0 : name === '마감' ? rest0.replace(/^(\d{1,4}\s*분?)\s+/, (x, n) => `${n} ${lead} `) : `${lead} ${rest0}`;
  if (!m || !DOC_CMDS.includes(name)) { toast('문서 댓글에서는 /할일 · /마감 · /승인만 쓸 수 있어요', true); return false; }
  const cur = (docsData.docs || []).find(x => x.no === no) || {};
  const roomId = cur.room || ROOM || (roomsList[0] && roomsList[0].id);
  if (name === '할일') {
    const who = docsData.members.find(x => rest.includes('@' + x.name));
    const what = rest.replace(/@\S+/g, '').replace(/\s+/g, ' ').trim();
    if (!what) { toast('/할일 다음에 내용을 적어 주세요', true); return false; }
    const res = await postJson(`/api/rooms/${roomId}/todos`, { text: `${what} (D${no})`, assignee: who ? who.id : null });
    if (res && res.error) { toast(res.error, true); return false; }
    toast(`할 일에 넣었어요${who ? ` · 담당 ${who.name}` : ''}`); return true;
  }
  if (name === '승인') {
    if (!rest) { toast('/승인 다음에 내용을 적어 주세요', true); return false; }
    const d = await docAct(no, 'comment', { text: `[승인 요청] ${rest}` });
    if (d) { openDocAt = d.updatedAt; drawDoc(d); }
    return !!d;
  }
  // /마감 N @대상 내용 → 확인 뒤, 방에 "이 문서 댓글로 제출" 마감 글을 올린다 (그 문서 댓글을 제출로 셈)
  const mm = rest.match(/^(\d{1,4})\s*분?\s+([\s\S]+)$/);
  if (!mm || !Number(mm[1]) || !/@\S/.test(mm[2])) { toast('예: /마감 20 @GPT 의견 주세요', true); return false; }
  const mins = Number(mm[1]);
  const due = new Date(Date.now() + mins * 60000).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const ok = await confirmBox(`<h4>마감 지시 보내기</h4><div class="dl-preview"><b>${due} 마감</b> <span class="muted">(${mins}분 뒤)</span></div>
    <p class="muted">대화창에 마감 글이 올라가고, D${no}에 단 문서 댓글을 제출로 세요.</p><p>${esc(mm[2])}</p>`, '보내기');
  if (!ok) return false;
  const res = await postJson(`/api/rooms/${roomId}/messages`, { text: `!문서댓글 D${no} [마감 ${mins}분] ${mm[2]}` });
  if (res && res.error) { toast(res.error, true); return false; }
  toast('마감 지시를 올렸어요'); return true;
}
