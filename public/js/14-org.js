// 조직 · 직급 · 팀 설정 (정식 탭 #org)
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
let orgOn = false;
let orgTab = 'members';
const orgCollapsed = new Set();
let orgEditTeam = null;
let orgEditMember = null;
let orgEditRank = null;
let orgRankAdding = false;
let orgEditTeamSet = null;
let orgTeamAdding = false;

function leaveOrg() {
  if (!orgOn) return;
  orgOn = false;
  document.body.classList.remove('org');
  $('org').hidden = true;
  roomsKey = '';
}

async function openOrg(reset = false) {
  if (typeof codeOn !== 'undefined' && codeOn) closeCode();
  if (homeOn) { homeOn = false; document.body.classList.remove('home'); $('home').hidden = true; }
  if (docsOn) leaveDocs();
  if (reset) {
    orgTab = 'members';
    orgEditTeam = null;
    orgEditMember = null;
    orgEditRank = null;
    orgRankAdding = false;
    orgEditTeamSet = null;
    orgTeamAdding = false;
  }
  orgOn = true;
  document.body.classList.add('org');
  document.body.classList.remove('thread-open', 'notes-open');
  $('org').hidden = false;
  history.replaceState(null, '', '#org');
  document.title = '조직 · SeenIt';
  ui.view = 'org'; saveUi();
  roomsKey = '';
  setRooms(false);
  if (typeof renderRooms === 'function' && roomsList.length) renderRooms(roomsList);
  if (typeof syncMobNav === 'function') syncMobNav();
  orgData = await (await fetch('/api/org')).json();
  drawOrgPage();
}
const openRoles = openOrg;

function drawOrgPage() {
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

  $('org-head-tabs').innerHTML = `
    <button type="button" role="tab" data-org-tab="members" class="${orgTab === 'members' ? 'on' : ''}" aria-selected="${orgTab === 'members'}">팀·구성원 (${data.members.length + 1})</button>
    <button type="button" role="tab" data-org-tab="settings" class="${orgTab === 'settings' ? 'on' : ''}" aria-selected="${orgTab === 'settings'}">직급·팀 설정</button>`;
  $('org-body').innerHTML = `<div class="org-wrap">${orgTab === 'members' ? membersTabHtml : settingsTabHtml}</div>`;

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
$('org').addEventListener('click', async e => {
  const tab = e.target.closest('[data-org-tab]');
  if (tab) { orgTab = tab.dataset.orgTab; return drawOrgPage(); }
  const fold = e.target.closest('[data-org-fold]');
  if (fold) {
    const k = fold.dataset.orgFold;
    if (orgCollapsed.has(k)) orgCollapsed.delete(k); else orgCollapsed.add(k);
    return drawOrgPage();
  }
  const tedit = e.target.closest('[data-org-team-edit]');
  if (tedit) {
    const k = tedit.dataset.orgTeamEdit;
    orgEditTeam = orgEditTeam === k ? null : k;
    orgCollapsed.delete(k);
    return drawOrgPage();
  }
  const mcard = e.target.closest('[data-org-member]');
  if (mcard && !e.target.closest('select, button, input, label, .org-card-edit')) {
    const id = mcard.dataset.orgMember;
    orgEditMember = orgEditMember === id ? null : id;
    return drawOrgPage();
  }
  if (e.target.closest('#rank-add-toggle')) { orgRankAdding = !orgRankAdding; return drawOrgPage(); }
  if (e.target.closest('#team-add-toggle')) { orgTeamAdding = !orgTeamAdding; return drawOrgPage(); }
  const tset = e.target.closest('[data-team-edit]');
  if (tset) {
    const t = tset.dataset.teamEdit;
    orgEditTeamSet = orgEditTeamSet === t ? null : t;
    return drawOrgPage();
  }
  const redit = e.target.closest('[data-rank-edit]');
  if (redit) {
    const id = Number(redit.dataset.rankEdit);
    orgEditRank = orgEditRank === id ? null : id;
    return drawOrgPage();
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
  const tsave = e.target.closest('[data-team-save]');
  if (tsave) {
    const from = tsave.dataset.teamSave;
    const inp = [...$('org').querySelectorAll('[data-team-rename-input]')].find(x => x.dataset.teamRenameInput === from);
    const name = inp ? inp.value.trim() : '';
    if (!name) return toast('팀 이름을 적어 주세요', true);
    if (name === from) { orgEditTeamSet = null; return drawOrgPage(); }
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
$('org').addEventListener('keydown', async e => {
  const mcard = e.target.closest('[data-org-member]');
  if (mcard && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('select, button, input, label, .org-card-edit')) {
    e.preventDefault();
    const id = mcard.dataset.orgMember;
    orgEditMember = orgEditMember === id ? null : id;
    return drawOrgPage();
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
$('org').addEventListener('change', async e => {
  const tm = e.target.closest('[data-team-id]');
  if (tm) {
    const res = await postJson('/api/roles', { id: tm.dataset.teamId, team: tm.value.trim() });
    if (res.error) { tm.value = tm.defaultValue; afterOrg(); return toast(res.error, true); }
    toast(tm.value.trim() ? `${tm.value.trim()}으로 정했어요` : '팀을 비웠어요');
    return afterOrg();
  }
  const sel = e.target.closest('[data-role-id]');
  if (sel) {
    const res = await postJson('/api/roles', { id: sel.dataset.roleId, rank: Number(sel.value) });
    if (res.error) {
      const was = [...sel.options].find(o => o.defaultSelected);
      if (was) sel.value = was.value;
      afterOrg();
      return toast(res.error, true);
    }
    toast('직급을 바꿨어요');
    return afterOrg();
  }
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
async function afterOrg() {
  docsKey = ''; friendsKey = '';
  if (typeof refresh === 'function') refresh();
  orgData = await (await fetch('/api/org')).json();
  if (orgOn) drawOrgPage();
}
$('org-row').addEventListener('click', () => { setRooms(false); openOrg(true); });
$('rail-org').addEventListener('click', () => openOrg(true));
$('org-rooms-toggle').addEventListener('click', () => setRooms(true));

