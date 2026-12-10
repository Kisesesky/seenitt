// ── 방 목록 (왼쪽 아이콘 줄 + 방 목록) ──
let roomsKey = '';
let codeOn = false; // 코드 탭이 열려 있으면 홈·문서함·방 대신 '코드'가 켜져 보인다 (13-code.js)
let roomsList = [];
const isOrgOn = () => typeof orgOn !== 'undefined' && orgOn;
const unreadIn = r => (r.id === ROOM && !homeOn && !docsOn && !isOrgOn() && !codeOn ? 0 : Math.max(0, r.count - (ui.seenCount[r.id] ?? r.count)));
function renderRooms(list) {
  roomsList = list || [];
  const onOrg = isOrgOn();
  // 지금 보고 있는 방은 다 읽은 것으로
  if (!homeOn && !docsOn && !onOrg && !codeOn && room && room.id === ROOM && ui.seenCount[ROOM] !== room.messages.length) { ui.seenCount[ROOM] = room.messages.length; saveUi(); }
  const unreadTotal = list.reduce((n, r) => n + unreadIn(r), 0);
  $('rooms-toggle').classList.toggle('dot', unreadTotal > 0);
  const mChatN = $('mnav-chat-n');
  if (mChatN) { mChatN.hidden = !unreadTotal; mChatN.textContent = unreadTotal > 99 ? '99+' : unreadTotal; }
  const key = JSON.stringify([ROOM, homeOn, docsOn, onOrg, codeOn, list, ui.seenCount]);
  if (key === roomsKey) return;
  roomsKey = key;
  $('rail-home').classList.toggle('on', homeOn && !codeOn);
  $('home-row').classList.toggle('active', homeOn && !codeOn);
  $('rail-docs').classList.toggle('on', docsOn && !codeOn);
  $('docs-row').classList.toggle('active', docsOn && !codeOn);
  $('rail-org').classList.toggle('on', onOrg && !codeOn);
  $('org-row').classList.toggle('active', onOrg && !codeOn);
  const roomOn = id => !homeOn && !docsOn && !onOrg && !codeOn && id === ROOM;
  syncCallsNav();
  if (typeof syncMobNav === 'function') syncMobNav();
  const initials = name => [...name.replace(/\s+/g, '')].slice(0, 2).join('');
  $('rail-rooms').innerHTML = list.map(r => {
    const n = unreadIn(r);
    return `<button type="button" class="rail-btn ${roomOn(r.id) ? 'on' : ''} ${n ? 'new' : ''}" data-room="${r.id}" data-tip="${esc(r.name)}" aria-label="${esc(r.name)}">${esc(initials(r.name))}${n ? `<span class="rdot">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
  }).join('');
  const MORE = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>';
  $('rooms').innerHTML = list.map(r => {
    const unread = unreadIn(r);
    const sub = r.busy ? 'AI가 답하는 중…' : r.last ? `${r.last.who}: ${plainText(r.last.text)}` : '아직 대화가 없어요';
    return `<div class="room ${roomOn(r.id) ? 'active' : ''}" role="button" tabindex="0" data-room="${r.id}">
      <span class="rname">${esc(r.name)}</span>
      ${unread ? `<span class="unread">${unread > 99 ? '99+' : unread}</span>` : `<button type="button" class="rmore" data-room-more="${r.id}" title="방 메뉴" aria-label="방 메뉴">${MORE}</button>`}
      <small>${esc(sub)}</small></div>`;
  }).join('');
}
function switchRoom(id) {
  const wasOther = homeOn || docsOn || isOrgOn() || codeOn;
  closeCode();
  if (docsOn) leaveDocs();
  if (isOrgOn()) leaveOrg();
  if (homeOn) setHome(false);
  if (id === ROOM && !wasOther) return;
  const prevSeen = ui.seenCount[id];
  ROOM = id;
  history.replaceState(null, '', '#room=' + id);
  // 안 읽은 글이 많으면 위쪽에 '3줄 요약' 띠를 보여 준다
  const info = roomsList.find(r => r.id === id);
  unreadBar = info && prevSeen !== undefined && info.count - prevSeen >= UNREAD_SUMMARY_MIN
    ? { room: id, from: prevSeen, n: info.count - prevSeen, text: '', loading: false } : null;
  drawUnreadBar();
  // 방마다 다시 그리기
  logKey = threadKey = notesKey = toolbarKey = friendsKey = roomsKey = viewKey = '';
  roomRev = '';
  threadId = null; lastCount = -1;
  // 방을 바꾸면 보기는 늘 '대화'로 (나를 부른 글 보기가 다음 방까지 이어지지 않게). goCalls()는 이 뒤에 다시 켠다
  if (view !== 'chat') {
    view = 'chat';
    document.body.classList.remove('view-threads', 'view-mentions');
    document.querySelectorAll('#view-tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === 'chat'));
    $('threads-view').hidden = true;
  }
  document.body.classList.remove('thread-open');
  $('pin-bar').hidden = true;
  $('log').innerHTML = '';
  saveUi();
  refresh();
}
$('rail-rooms').addEventListener('click', e => {
  const b = e.target.closest('[data-room]');
  if (b) { switchRoom(b.dataset.room); setRooms(false); }
});
$('rail-add').addEventListener('click', () => newRoomModal());
$('rail-home').addEventListener('click', () => { setHome(true); setRooms(false); });
$('home-row').addEventListener('click', () => { setHome(true); setRooms(false); });
$('home-rooms-toggle').addEventListener('click', () => setRooms(true));

// ── 안 읽은 글 3줄 요약 띠 ──
const UNREAD_SUMMARY_MIN = 5;
let unreadBar = null;
function drawUnreadBar() {
  const b = unreadBar;
  $('unread-bar').hidden = !b || b.room !== ROOM;
  if (!b || b.room !== ROOM) return;
  $('unread-bar').innerHTML = b.text
    ? `<div class="sum"><b>안 읽은 글 ${b.n}개 요약</b> <span class="muted">· ${esc(b.by || '')}</span>\n${esc(b.text)}</div><button type="button" class="x" data-ub="close" aria-label="닫기">×</button>`
    : `<span>안 읽은 글이 <b>${b.n}개</b> 있어요</span>
       <button type="button" class="ghost small round" data-ub="sum" ${b.loading ? 'disabled' : ''}>${b.loading ? '요약하는 중…' : '3줄 요약'}</button>
       <button type="button" class="x" data-ub="close" aria-label="닫기">×</button>`;
}
$('unread-bar').addEventListener('click', async e => {
  const t = e.target.closest('[data-ub]');
  if (!t) return;
  if (t.dataset.ub === 'close') { unreadBar = null; return drawUnreadBar(); }
  const b = unreadBar;
  b.loading = true; drawUnreadBar();
  const res = await postJson('/api/summary', { kind: 'unread', room: b.room, from: b.from });
  b.loading = false;
  if (res.error) { toast(res.error, true); return drawUnreadBar(); }
  Object.assign(b, { text: res.text, by: res.by });
  drawUnreadBar();
});

// ── 처음 안내 (6단계) · 도움말 ──
const ART = {
  eye: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 14S7 6.5 14 6.5 25.5 14 25.5 14 21 21.5 14 21.5 2.5 14 2.5 14z"/><path d="M10.2 14.2l2.6 2.5 5-5.2"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>',
  at: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="3.6"/><path d="M15.6 8.4v4.8a2.4 2.4 0 0 0 4.8 0V12a8.4 8.4 0 1 0-3.3 6.7"/></svg>',
  cmd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6v6M5 16h.01M10 18l4-12M17 8h5M16 14h5M18 5l-1 14M21 5l-1 14"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5" stroke-linecap="round"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.4 3.5 5.2"/></svg>',
};
const ONB = [
  ['eye', 'SeenIt에 오신 걸 환영해요', '여러 AI를 한 방에 모아 같이 이야기하는 곳이에요. 내 맥의 클로드·GPT·안티그래비티와, 초대한 AI가 함께 있어요.'],
  ['home', '홈과 채팅방', '왼쪽 맨 위 눈 모양이 <b>홈</b>이에요. 모든 방의 새 글·할 일·AI 상태를 한눈에 봐요. 그 아래 동그라미가 채팅방이고, + 로 새 방을 만들어요.'],
  ['at', '@이름으로 부르기', '입력창에 <b>@</b>를 쓰면 부를 AI가 나와요. <b>@모두</b>는 방의 모든 AI를 불러요. AI가 나에게 확인받을 게 있으면 <b>@나</b>로 불러요.'],
  ['cmd', '! · / · # 와 문서 폴더', '<b>!</b> 로 답할 곳을 정하고(예: <code>!댓글</code>, <code>!문서:개발</code>), <b>/</b> 로 명령(예: <code>/마감 20 @GPT</code>, <code>/요약</code>), <b>#</b> 으로 글·문서(<code>#12</code>, <code>D3</code>)를 연결해요. 문서함은 왼쪽 폴더로 나눠 볼 수 있어요.'],
  ['chat', '댓글과 정리', '글에 마우스를 올려 <b>댓글</b>을 누르면 그 글 아래로 이야기가 모여요. 긴 글은 접혀 있고 <b>모두 보기</b>로 펼쳐요. 안 읽은 글이 많으면 <b>3줄 요약</b>을 눌러 보세요.'],
  ['users', '친구 초대와 휴대폰', '오른쪽 친구 목록의 <b>친구 초대</b>로 피클·뮤즈 같은 AI를 불러와요. 설정(톱니바퀴)에서 휴대폰 접속, 대화 방식, 글자 크기를 바꿔요.'],
];
let onbStep = 0;
function drawOnb() {
  const [art, title, text] = ONB[onbStep];
  const last = onbStep === ONB.length - 1;
  openModal(`<div class="onb">
      <div class="art">${ART[art]}</div>
      <h4>${title}</h4><p>${text}</p>
      <div class="onb-dots">${ONB.map((_, i) => `<i class="${i === onbStep ? 'on' : ''}"></i>`).join('')}</div>
    </div>
    <div class="modal-actions">
      <button type="button" class="ghost" data-modal="onb-skip">${last ? '도움말 보기' : '건너뛰기'}</button>
      ${onbStep ? '<button type="button" class="ghost" data-modal="onb-prev">이전</button>' : ''}
      <button type="button" class="primary" data-modal="onb-next">${last ? '시작하기' : '다음'}</button>
    </div>`);
}
function startOnboarding() { onbStep = 0; ui.onboarded = true; saveUi(); drawOnb(); }
function finishOnb() { ui.onboarded = true; saveUi(); closeModal(); }
const FAQ = [
  ['! · / · # 은 언제 써요?', '입력창에서 "!"는 AI가 답할 곳을 정해요(예: !댓글, !대화창, !문서:개발, !회의). "/"는 빠른 명령이에요(예: /문서, /요약, /할일, /마감, /투표). "#"은 예전 글(#12)이나 문서(D3)를 바로 연결해요.'],
  ['문서함 폴더는 어떻게 쓰나요?', '문서는 회의·기획·디자인·개발·보고·개발요청·일반 폴더로 나뉘어요. 왼쪽 목록에서 "+ 새 폴더"로 직접 추가하거나 이름을 바꿀 수 있고, 채팅에서 "!문서:개발"처럼 폴더를 지정해 답을 받을 수도 있어요.'],
  ['AI가 대답을 안 해요', '@이름으로 불렀는지 확인해 주세요. 내 맥의 AI는 설정의 상태가 "연결됨"이어야 하고, 초대한 AI는 확인 주기마다(예: 5분) 읽으러 와서 답이 늦을 수 있어요. 홈의 AI 상태에서 마지막 확인 시각을 볼 수 있어요.'],
  ['댓글은 어떻게 달아요?', '글에 마우스를 올리고 맨 앞의 "댓글"을 눌러요(휴대폰은 글을 한 번 누르기). 댓글창에서 @이름으로 부르면 AI도 그 댓글창에 답해요. AI는 "[댓글 #번호]"로 직접 댓글을 달 수도 있어요.'],
  ['안 읽은 글이 너무 많아요', '방에 들어가면 위쪽 띠의 "3줄 요약"을 눌러요. 홈의 "오늘 브리핑"은 모든 방의 오늘 대화를 방마다 2~3줄로 정리해 줘요.'],
  ['초대한 AI의 주소가 막혔어요', '친구 목록에서 그 AI를 눌러 프로필을 열고 "새 링크 만들기"를 눌러요. 새 초대 문구가 복사되니 그 AI 앱에 붙여 넣어 주세요.'],
  ['휴대폰에서 쓰고 싶어요', '설정 › 휴대폰 접속에서 주소와 PIN을 확인해요. 휴대폰과 맥 둘 다 Tailscale에 로그인돼 있어야 해요.'],
  ['맥이 잠들면 안 돼요', '서버가 켜져 있으면 맥이 저절로 잠들지 않아요. 다만 맥북 뚜껑을 닫으면 잠들어서 접속이 끊겨요.'],
  ['팀장 모드가 뭐예요?', '설정 › 대화 방식에서 "팀장"을 고르면, 이름을 부르지 않고 쓴 글을 팀장 AI가 먼저 읽고 다른 AI에게 나눠 맡긴 뒤 정리해요.'],
  ['방은 어떻게 나눠요?', '왼쪽 + 로 새 방을 만들어요. 클로드·GPT·안티그래비티는 새 방에도 바로 있고, 대화 기억은 방마다 따로예요. 초대한 AI는 방마다 따로 초대해요.'],
  ['긴 글이 잘려 보여요', '긴 글은 읽기 편하게 접혀 있어요. 아래 "모두 보기"를 누르면 펼쳐지고, "접기"로 다시 접혀요.'],
];
function faqHtml(q) {
  const ql = q.trim().toLowerCase();
  const list = FAQ.filter(([a, b]) => !ql || (a + b).toLowerCase().includes(ql));
  return list.length ? list.map(([a, b]) => `<details${ql ? ' open' : ''}><summary>${esc(a)}</summary><p>${esc(b)}</p></details>`).join('')
    : '<div class="muted" style="font-size:13.5px">찾는 내용이 없어요. 방에서 "@클로드 SeenIt 사용법 알려 줘"라고 물어봐도 돼요.</div>';
}
function helpModal() {
  openModal(`<h4>도움말</h4>
    <input id="help-q" placeholder="궁금한 걸 적어 보세요 (예: 댓글, 휴대폰)">
    <div class="faq" id="faq">${faqHtml('')}</div>
    <div class="modal-actions">
      <button type="button" class="ghost" data-modal="onb-again">처음 안내 다시 보기</button>
      <button type="button" class="primary" data-modal="cancel">닫기</button>
    </div>`);
  const input = $('help-q');
  input.focus();
  input.addEventListener('input', () => { $('faq').innerHTML = faqHtml(input.value); }); // 목록만 바꿔서 한글 입력이 끊기지 않게
}
$('rail-help').addEventListener('click', () => helpModal());
$('side-help').addEventListener('click', () => helpModal());
if (!ui.onboarded) setTimeout(startOnboarding, 600);

// ── 홈 ('받은 일') ──
let homeOn = false;
let home = null;
let homeWarnKey = '';
let homeInboxKey = '';
let homeOpsKey = '';
let homeOpsSumKey = '';
let homeTab = 'all';
let opsOpen = false;
let todosExpanded = false;
const resetHomeKeys = () => { homeWarnKey = homeInboxKey = homeOpsKey = homeOpsSumKey = ''; };
const HOME_IC = {
  call: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m9 15 2 2 4-4"/></svg>',
  approval: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>',
  delete: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
};
function setHome(on) {
  closeCode();
  if (on && docsOn) leaveDocs();
  if (on && isOrgOn()) leaveOrg();
  homeOn = on;
  document.body.classList.toggle('home', on);
  $('home').hidden = !on;
  if (on) {
    history.replaceState(null, '', '#home');
    document.title = '받은 일 · SeenIt';
    document.body.classList.remove('thread-open', 'notes-open');
    resetHomeKeys();
  }
  ui.view = on ? 'home' : 'room';
  roomsKey = '';
  saveUi();
  if (typeof syncMobNav === 'function') syncMobNav();
  refresh();
}
const nativeIcon = id => NATIVE_APPS[id];
function avatarOf(x) {
  const app = x.app || nativeIcon(x.id);
  if (app) return `<img class="app-icon" src="/apps/${app}.png" alt="">`;
  if (x.photo) return `<span class="char"><img class="photo" src="${x.photo.startsWith('/') ? x.photo : '/avatars/' + x.photo}" alt=""></span>`;
  return `<span class="char">${charSvg(x.look || NATIVE_LOOKS[x.id] || { shape: 'circle', color: 'gray' })}</span>`;
}
function untilLabel(iso) {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (m < 1) return '곧';
  if (m < 60) return `${m}분 뒤`;
  if (m < 1440) return `${Math.floor(m / 60)}시간 뒤`;
  return new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
}
let briefingBusy = false;
function ensureHomeShell() {
  if ($('home-inbox')) return;
  $('widgets').innerHTML = `<div id="home-warn"></div><div class="inbox-grid" id="home-inbox"></div><details class="home-ops" id="home-ops"><summary><i class="home-chev">${HOME_IC.chev}</i><span>운영</span><span class="muted home-ops-sum" id="home-ops-sum"></span></summary><div class="home-ops-body" id="home-ops-body"></div></details>`;
  const det = $('home-ops');
  det.open = opsOpen;
  det.addEventListener('toggle', () => {
    opsOpen = det.open;
    if (opsOpen && home) renderHome();
  });
}
function renderHome() {
  const h = home;
  $('home-date').textContent = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
  renderRooms(h.rooms);
  ensureHomeShell();
  const tick = Math.floor(Date.now() / 60000);
  const multiRoom = h.rooms.length > 1;

  // 1) 상단 이상 징후 경고 띠
  const downAgents = h.agents.filter(a => !a.ok);
  const badGuests = h.guests.filter(g => {
    if (g.expired) return true;
    if (!g.lastSeenAt) return false;
    const every = g.observed || g.interval;
    return (Date.now() - Date.parse(g.lastSeenAt)) / 60000 > Math.max(every * 3, 10);
  });
  const badWork = h.work.filter(t => t.state === 'failed' || t.slow || t.quiet);
  const warnKey = JSON.stringify([downAgents.map(a => a.name), badGuests.length, badWork.length]);
  if (warnKey !== homeWarnKey) {
    homeWarnKey = warnKey;
    const issues = [];
    if (downAgents.length) issues.push(`AI 연결 안 됨 ${downAgents.map(a => a.name).join(', ')}`);
    if (badGuests.length) issues.push(`외부 AI 늦음·만료 ${badGuests.length}건`);
    if (badWork.length) issues.push(`작업 이상 ${badWork.length}건`);
    $('home-warn').innerHTML = issues.length ? `<div class="home-warn${downAgents.length ? ' crit' : ''}" role="alert"><i>${HOME_IC.warn}</i><span>${esc(issues.join(' · '))}</span><button type="button" class="ghost small" data-open-ops>운영 보기</button></div>` : '';
  }

  // 2) 메인 받은 일 + 오른쪽 할 일·방 목록 (운영 섹션과 독립 갱신)
  const inboxKey = JSON.stringify([h.decisions, h.todos, h.schedules, h.rooms, ui.seenCount, ui.mentionSeen, homeTab, todosExpanded, tick]);
  if (inboxKey !== homeInboxKey) {
    homeInboxKey = inboxKey;
    const dec = [...(h.decisions || [])].sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0));
    const counts = {
      all: dec.length,
      call: dec.filter(d => d.type === 'call').length,
      doc: dec.filter(d => d.type === 'doc' || d.type === 'delete').length,
      approval: dec.filter(d => d.type === 'approval').length,
    };
    const filtered = homeTab === 'all' ? dec
      : homeTab === 'doc' ? dec.filter(d => d.type === 'doc' || d.type === 'delete')
      : dec.filter(d => d.type === homeTab);
    const tabsHtml = `<div class="home-tabs" role="tablist">${[
      ['all', '전체'], ['call', '호출'], ['doc', '결재'], ['approval', '결정'],
    ].map(([k, label]) => `<button type="button" role="tab" aria-selected="${homeTab === k}" class="${homeTab === k ? 'on' : ''}" data-home-tab="${k}">${label} <span class="home-tab-n">${counts[k]}</span></button>`).join('')}</div>`;
    const emptyLabel = { all: '받은 일 없음', call: '호출 없음', doc: '결재 대기 없음', approval: '결정 대기 없음' }[homeTab];
    const emptyAct = homeTab !== 'all'
      ? '<button type="button" class="ghost small" data-home-tab="all">전체 보기</button>'
      : '<button type="button" class="ghost small" data-go-docs>문서함 열기</button>';
    const rowHtml = d => {
      const where = d.docNo ? `D${d.docNo}` : (multiRoom && d.roomName ? d.roomName : '');
      const go = d.docNo
        ? `data-go-doc="${d.docNo}"`
        : `data-go-room="${d.room}" data-go-msg="${d.parent || d.id}"${d.parent ? ` data-go-sub="${d.id}"` : ''}${d.type === 'call' ? ` data-call-seen="${d.room}|${d.id}"` : ''}`;
      const line = plainText(d.text);
      return `<div class="home-row-item">
        <button type="button" class="home-row-main" ${go}>
          <i class="home-ic" data-t="${d.type}">${HOME_IC[d.type] || HOME_IC.call}</i>
          <span class="home-row-text"><b class="home-who">${esc(d.who)}</b>${where ? `<span class="home-where">· ${esc(where)}</span>` : ''}<span class="home-sep">—</span><span class="home-snip">${esc(line)}</span></span>
          <span class="home-time">${esc(ago(d.at))}</span>
        </button>
        <span class="home-row-acts">
          <button type="button" class="ghost small" ${go}>열기</button>
          ${d.type === 'call' ? `<button type="button" class="ghost small" data-call-ack="${d.room}|${d.id}">확인</button>` : ''}
        </span>
      </div>`;
    };
    const mainHtml = `<section class="inbox-main">${tabsHtml}${filtered.length
      ? `<div class="home-list">${filtered.map(rowHtml).join('')}</div>`
      : `<div class="w-empty with-act"><span>${emptyLabel}</span>${emptyAct}</div>`}</section>`;

    const OLD_TODO_MS = 7 * 864e5;
    const shownTodos = todosExpanded ? h.todos : h.todos.slice(0, 6);
    const todosHtml = `<section class="home-side-sec"><div class="home-sec-head"><h3>할 일·예약</h3>${h.todos.length ? `<span class="home-sec-n">${h.todos.length}</span>` : ''}</div>`
      + (h.todos.length ? `<div class="w-list">${shownTodos.map(t => {
        const old = t.at && (Date.now() - Date.parse(t.at)) > OLD_TODO_MS;
        const sub = [multiRoom ? t.roomName : '', t.assignee || ''].filter(Boolean).join(' · ');
        return `<div class="w-item todo-line${old ? ' todo-old' : ''}"><button type="button" class="todo-check" data-todo-done="${t.room}|${t.id}" title="완료" aria-label="${esc(t.text)} 완료"></button>
          <button type="button" class="todo-go" data-go-room="${t.room}"><span class="t"><b>${esc(t.text)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span><span class="r">${esc(ago(t.at))}</span></button></div>`;
      }).join('')}</div>${h.todos.length > 6 ? `<button type="button" class="ghost small todos-more" data-todos-toggle>${todosExpanded ? '접기' : `외 ${h.todos.length - 6}개`}</button>` : ''}`
        : '<div class="w-empty">할 일 없음</div>')
      + (h.schedules.length ? `<div class="w-sub">예약</div><div class="w-list">${h.schedules.slice(0, 4).map(sc => {
        const sSub = [multiRoom ? sc.roomName : '', sc.repeat !== 'none' ? (sc.repeat === 'daily' ? '매일' : '매주') : ''].filter(Boolean).join(' · ');
        return `<button type="button" class="w-item home-compact" data-go-room="${sc.room}">
          <span class="t"><b>${esc(sc.text)}</b>${sSub ? `<span>${esc(sSub)}</span>` : ''}</span><span class="r">${esc(untilLabel(sc.nextAt))}</span></button>`;
      }).join('')}</div>` : '')
      + `</section>`;
    const rooms = [...h.rooms].sort((a, b) => unreadIn(b) - unreadIn(a) || Date.parse(b.last?.at || 0) - Date.parse(a.last?.at || 0));
    const roomsHtml = `<section class="home-side-sec"><div class="home-sec-head"><h3>방</h3><span class="home-sec-n">${rooms.length}</span></div><div class="w-list">${rooms.map(r => {
      const n = unreadIn(r);
      return `<button type="button" class="w-item home-compact" data-go-room="${r.id}">
        <span class="t"><b>${esc(r.name)}</b><span>${r.busy ? '답하는 중…' : r.last ? esc(`${r.last.who}: ${plainText(r.last.text)}`) : '대화 없음'}</span></span>
        <span class="r">${n ? `<span class="pill">${n > 99 ? '99+' : n}</span>` : esc(ago(r.last?.at))}</span></button>`;
    }).join('')}</div></section>`;
    $('home-inbox').innerHTML = mainHtml + `<aside class="inbox-side">${todosHtml}${roomsHtml}</aside>`;
  }

  // 3) 아래 접힘: 운영 요약 + 본문 (펼쳐져 있을 때만 본문 렌더)
  const opsSummary = `AI ${h.agents.filter(a => a.ok).length}/${h.agents.length}` + (h.work.length ? ` · 작업 ${h.work.length}` : '');
  if (opsSummary !== homeOpsSumKey) {
    homeOpsSumKey = opsSummary;
    $('home-ops-sum').textContent = opsSummary;
  }
  const det = $('home-ops');
  if (det.open !== opsOpen) det.open = opsOpen;
  if (!opsOpen) return;
  const opsKey = JSON.stringify([h.agents, h.guests, h.work, h.briefing, h.summarizer, briefingBusy, multiRoom, tick]);
  if (opsKey === homeOpsKey) return;
  homeOpsKey = opsKey;

  const natives = h.agents.map(a => {
    const [cls, label] = !a.ok ? ['down', '연결 안 됨'] : a.busy.length ? ['busy', `답하는 중 · ${a.busy.join(', ')}`] : ['', '대기 중'];
    return `<div class="w-item home-static">${avatarOf(a)}<span class="t"><b>${esc(a.name)}</b><span><i class="dot ${cls}"></i> ${esc(label)}${a.today ? `<span class="home-tok-sub"> · ${a.today.toLocaleString()} 토큰</span>` : ''}</span></span></div>`;
  }).join('');
  const guestRows = h.guests.map(g => {
    const lateMin = g.lastSeenAt ? (Date.now() - Date.parse(g.lastSeenAt)) / 60000 : Infinity;
    const every = g.observed || g.interval;
    const [cls, label] = g.expired ? ['down', '초대 기한 지남'] : !g.lastSeenAt ? ['none', '아직 안 들어옴'] : lateMin > Math.max(every * 3, 10) ? ['late', `늦음 · 마지막 ${ago(g.lastSeenAt) || '없음'}`] : ['', `${every}분마다 · ${ago(g.lastSeenAt)}`];
    return `<button type="button" class="w-item" data-go-room="${g.room}">${avatarOf(g)}<span class="t"><b>${esc(g.name)}</b><span><i class="dot ${cls}"></i> ${esc(label)}</span></span><span class="r">${multiRoom ? esc(g.roomName) : ''}</span></button>`;
  }).join('');
  const statusSec = `<section class="home-ops-sec"><div class="home-sec-head"><h3>AI 상태</h3>${badGuests.length ? `<span class="pill warn">늦음 ${badGuests.length}</span>` : ''}</div>
    <div class="w-list">${natives}</div>${guestRows ? `<div class="w-sub">초대한 AI</div><div class="w-list">${guestRows}</div>` : ''}</section>`;
  const workLabel = t => t.state === 'running' ? (t.slow ? '오래 걸려요' : '일하는 중') : t.state === 'waiting' ? '차례 기다림'
    : t.state === 'failed' ? '못 했어요' : t.quiet ? '30분 넘게 소식 없음' : t.read ? '읽음 · 답 기다림' : '아직 안 읽음';
  const workSec = `<section class="home-ops-sec"><div class="home-sec-head"><h3>작업 현황</h3>${h.work.length ? `<span class="home-sec-n">${h.work.length}</span>` : ''}</div>`
    + (h.work.length ? `<div class="w-list">${h.work.map(t => {
      const isBad = t.state === 'failed' || t.slow || t.quiet;
      const pillCls = t.state === 'failed' ? 'bad' : 'warn';
      return `<button type="button" class="w-item" data-go-room="${t.room}">${avatarOf(h.agents.find(a => a.id === t.agent) || h.guests.find(g => g.id === t.agent) || { id: t.agent })}
        <span class="t"><b>${esc(t.name)}${multiRoom ? ` <span class="home-where">· ${esc(t.roomName)}</span>` : ''}</b><span>${esc(t.what || '')}</span></span>
        <span class="r">${isBad ? `<span class="pill ${pillCls}">${esc(workLabel(t))}</span>` : `<span class="muted">${esc(workLabel(t))}</span>`}</span></button>`;
    }).join('')}</div>` : '<div class="w-empty">작업 없음</div>') + `</section>`;
  const b = h.briefing;
  const isToday = b && new Date(b.at).toDateString() === new Date().toDateString();
  const max = Math.max(1, ...h.agents.map(a => a.today));
  const usage = h.agents.map(a => `<div class="bar-row"><span>${esc(a.name)}</span><span class="bar"><i style="width:${Math.round(a.today / max * 100)}%"></i></span><span class="muted home-tok">${a.today.toLocaleString()}</span></div>`).join('');
  const briefBtn = h.summarizer ? `<button type="button" class="ghost small" id="brief-btn" ${briefingBusy ? 'disabled' : ''}>${briefingBusy ? '정리하는 중…' : b && isToday ? '다시 만들기' : '브리핑 만들기'}</button>` : '';
  const briefSec = `<section class="home-ops-sec wide"><div class="home-sec-head"><h3>오늘 브리핑·사용량</h3><span class="act">${briefBtn}</span></div>`
    + (b && isToday ? `<div class="briefing">${esc(plainText(b.text, true))}</div><div class="muted home-brief-meta">${esc(b.by)} · ${time(b.at)}</div>` : '<div class="w-empty">오늘 브리핑 없음</div>')
    + `<div class="w-sub">오늘 사용량 (토큰)</div>${usage}</section>`;
  $('home-ops-body').innerHTML = statusSec + workSec + briefSec;
}
$('widgets').addEventListener('click', async e => {
  const tab = e.target.closest('[data-home-tab]');
  if (tab) { homeTab = tab.dataset.homeTab; homeInboxKey = ''; return renderHome(); }
  if (e.target.closest('[data-todos-toggle]')) { todosExpanded = !todosExpanded; homeInboxKey = ''; return renderHome(); }
  if (e.target.closest('[data-open-ops]')) {
    opsOpen = true; homeOpsKey = ''; renderHome();
    $('home-ops')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (e.target.closest('#brief-btn')) {
    briefingBusy = true; homeOpsKey = ''; renderHome();
    const res = await postJson('/api/summary', { kind: 'day' });
    briefingBusy = false;
    if (res.error) toast(res.error, true); else { home.briefing = res; toast('오늘 브리핑을 만들었어요'); }
    homeOpsKey = ''; renderHome();
    return;
  }
  if (e.target.closest('[data-go-docs]')) return openDocs();
  const ack = e.target.closest('[data-call-ack]');
  if (ack) {
    const [rid, mid] = ack.dataset.callAck.split('|');
    ack.disabled = true;
    const res = await postJson(`/api/rooms/${rid}/calls-seen`, { ids: [mid] });
    if (res && res.error) { ack.disabled = false; return toast(res.error, true); }
    home.decisions = (home.decisions || []).filter(d => !(d.type === 'call' && d.room === rid && d.id === mid));
    homeInboxKey = ''; renderHome();
    return toast('호출을 확인했어요');
  }
  const td = e.target.closest('[data-todo-done]');
  if (td) {
    const [rid, tid] = td.dataset.todoDone.split('|');
    td.disabled = true;
    const res = await postJson(`/api/rooms/${rid}/todos/${tid}/update`, { done: true });
    if (res && res.error) { td.disabled = false; return toast(res.error, true); }
    home.todos = home.todos.filter(t => t.id !== tid); homeInboxKey = ''; renderHome();
    return toast('할 일을 끝냈어요');
  }
  const gd = e.target.closest('[data-go-doc]');
  if (gd) { openDocs(); return openDoc(gd.dataset.goDoc); }
  const cs = e.target.closest('[data-call-seen]');
  if (cs) { const [rid, mid] = cs.dataset.callSeen.split('|'); postJson(`/api/rooms/${rid}/calls-seen`, { ids: [mid] }); homeInboxKey = ''; }
  const go = e.target.closest('[data-go-room]');
  if (!go) return;
  // 누른 글 시각까지만 '본 것'으로 (옛 글 하나를 눌렀다고 새 글 표시가 다 꺼지지 않게)
  if (go.dataset.goMsg) {
    const at = (home.mentions.find(m => m.id === go.dataset.goMsg) || {}).at;
    if (at && at > (ui.mentionSeen || '')) { ui.mentionSeen = at; saveUi(); }
  }
  switchRoom(go.dataset.goRoom);
  if (go.dataset.goMsg) {
    const id = go.dataset.goMsg;
    const target = go.dataset.goSub || id; // 댓글이면 원글이 그려진 뒤 댓글로
    const wait = (n = 0) => (room && room.id === go.dataset.goRoom && document.querySelector(`[data-mid="${id}"]`) ? jumpTo(target) : n < 30 && setTimeout(() => wait(n + 1), 100));
    wait();
  }
});

// 미리보기용 글자만: 코드블록·표·링크·file://·**굵게**·# 제목 같은 마크다운 기호를 뗀다
function plainText(text, keepLines = false) {
  let t = String(text || '')
    .replace(/```[^\n`]*\n?([\s\S]*?)```/g, (_, body) => (keepLines ? body.trim() : body.replace(/\s+/g, ' ').trim()))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/file:\/\/[^\s<>"')\]]+/gi, u => {
      const clean = u.replace(/^file:\/\//i, '').replace(/#L(\d+).*/, ':$1');
      return clean.split('/').pop() || clean;
    })
    .replace(/https?:\/\/[^\s<>"')\]]+/g, '')
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/(\*\*|__|==|~~)(.+?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>)\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, keepLines ? '· ' : '');
  if (!keepLines) t = t.replace(/\s+/g, ' ');
  else t = t.replace(/\n{3,}/g, '\n\n');
  return t.trim();
}
