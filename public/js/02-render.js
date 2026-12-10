// ── 그리기 ──────────────────────────────────────────────
function render(data) {
  room = data;
  if (data && data.rev) roomRev = String(data.rev);
  const onMac = room.viewer === 'mac';
  $('room-name').textContent = room.name;
  document.title = `${room.name} · SeenIt`;
  if (document.activeElement !== $('rename-room')) $('rename-room').value = room.name;
  $('phone-panel').hidden = !onMac;
  document.querySelector('.set-nav [data-cat="phone"]').hidden = !onMac;
  $('invite-toggle').hidden = !onMac;

  const guests = activeGuests();
  const everyone = [...room.agents.map(a => a.id), ...guests.map(g => g.id)];
  $('faces').innerHTML = everyone.slice(0, 6).map(id => appIcon(id) ? `<span class="tipw" data-tip="${esc(nameOf(id))}">${appIcon(id)}</span>` : charEl(id, null, nameOf(id))).join('') + (everyone.length > 6 ? `<span class="more-n">+${everyone.length - 6}</span>` : '');
  $('count').textContent = `${everyone.length}명`;

  renderFriends(onMac);
  renderToolbar();
  if (onMac) { renderPublic(); renderPhone(); }

  const thinking = room.agents.filter(a => a.status === 'thinking');
  const activeTasks = (room.tasks || []).filter(t => t.state === 'running' || t.state === 'waiting');
  if (thinking.length || activeTasks.length) {
    const names = [...new Set([...thinking.map(a => a.name), ...activeTasks.map(t => t.name)])];
    const running = activeTasks.find(t => t.state === 'running') || activeTasks[0];
    const since = running ? (running.startedAt || running.queuedAt || '') : '';
    const what = running && running.what ? running.what.replace(/\s+/g, ' ').trim().slice(0, 48) : '';
    const waitN = activeTasks.filter(t => t.state === 'waiting').length;
    $('typing').innerHTML = `<div class="typing-pill"><span class="dots"><i></i><i></i><i></i></span><b>${esc(names.join(', '))}</b><span>작업 중</span>${since ? `<span class="typing-elapsed" data-since="${esc(since)}"></span>` : ''}${waitN ? `<span class="typing-wait">대기 ${waitN}</span>` : ''}${what ? `<span class="typing-what">${esc(what)}</span>` : ''}<button type="button" class="typing-work-btn" data-open-work>현황</button></div>`;
  } else {
    $('typing').innerHTML = '';
  }

  renderRooms(room.rooms);
  drawUnreadBar();
  checkMention(room.lastMention);
  renderMeRow();
  $('pins-count').textContent = (room.pins || []).filter(id => room.messages.some(m => m.id === id && !m.deleted)).length || '';
  if (!$('pins-pop').hidden) drawPins();

  renderLog();
  renderThread();
  renderNotes();
  renderPin();
  renderCalls();
  renderSaved();
  renderWork();
  renderViews();
}

// ── 메시지 그리기 ─────────────────────────────────────
// 방 주인 배지: 노란 왕관(Lucide Crown, ISC 라이선스) + '대표'
const CROWN = '<svg class="crown" viewBox="0 0 24 24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14" fill="none"/></svg>';
const ownerBadge = () => `<span class="team-badge owner">${CROWN}대표</span>`;
const ICON = {
  poll: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 19V11M12 19V5M19 19v-5"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 5.5l3 3L8 19H5v-3z"/><path d="M13.5 7.5l3 3"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7.5l4.5 4.5v12.5h-12z"/><path d="M13.5 3.5V8.5h5"/><path d="M9 12.5h6M9 16h4"/></svg>',
  reply: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 14c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2"/><path d="M9.5 9.5h.01M14.5 9.5h.01" stroke-width="2.4"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9.5L12 4l7 5.5v1H5z"/><path d="M12 10.5V20"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M6.5 4h11v16l-5.5-4-5.5 4z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/></svg>',
};
const REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];
let threadId = null; // 열려 있는 댓글 스레드의 원글 id

const myName = () => (room && room.me && room.me.name) || (typeof docsData !== 'undefined' && docsData && docsData.me && docsData.me.name) || '나';
function myAvatar(extra = '') {
  const me = (room && room.me) || (typeof docsData !== 'undefined' && docsData && docsData.me) || {};
  if (me.photo) return `<span class="char me-photo"${extra}><img class="photo" src="/avatars/${me.photo}" alt=""></span>`;
  if (me.look) return `<span class="char"${extra}>${charSvg(me.look)}</span>`;
  return `<span class="char me-av"${extra} aria-hidden="true">나</span>`;
}
function nameOf(id) {
  if (id === 'me') return myName();
  if (id === 'gemini-api') return '제미나이(API)'; // 예전에 잠깐 쓰던 API 제미나이의 글
  const m = [...room.agents, ...room.guests].find(x => x.id === id);
  return m ? m.name : id;
}
function noOf(id) { return room.messages.findIndex(m => m.id === id) + 1; }

// ── ``` 코드 블록 상자 (대화창·댓글·문서 같이). ```diff 는 +줄 초록·-줄 빨강, 그 밖의 언어는 코드 탭 문법 색 ──
const CB_LANG = { javascript: 'js', js: 'js', ts: 'js', typescript: 'js', jsx: 'js', tsx: 'js', json: 'json', css: 'css', html: 'html', xml: 'html', md: 'md', markdown: 'md', py: 'py', python: 'py', sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh' };
function diffLinesHtml(raw) {
  return String(raw || '').replace(/\n$/, '').split('\n').map(s => {
    const k = /^@@/.test(s) ? 'hunk' : /^\+(?!\+\+ )/.test(s) ? 'add' : /^-(?!-- )/.test(s) ? 'del' : 'ctx';
    const sign = k === 'add' || k === 'del' ? s[0] : '';
    return `<span class="cb-line ${k}"><span class="cb-sign">${esc(sign || ' ')}</span>${esc(sign ? s.slice(1) : s) || ' '}</span>`;
  }).join('');
}
function codeBlockHtml(lang, raw) {
  const l = String(lang || '').trim().toLowerCase();
  const text = String(raw || '').replace(/\n$/, '');
  let body;
  if (l === 'diff' || l === 'patch') {
    body = diffLinesHtml(text);
  } else {
    const hl = CB_LANG[l] && typeof highlight === 'function' && text.length < 200000 ? highlight(text, CB_LANG[l]) : text.split('\n').map(esc);
    body = hl.map(s => `<span class="cb-line"><span class="lc">${s || ' '}</span></span>`).join('');
  }
  return `<div class="cblock"><div class="cb-head"><span>${esc(l || '코드')}</span><button type="button" class="cb-copy" title="복사">복사</button></div><pre class="cb-body${l === 'diff' || l === 'patch' ? ' diff' : ''}">${body}</pre></div>`;
}
// 글을 ``` 블록과 나머지로 나눠, 나머지는 fn으로 처리 (블록 앞뒤 빈 줄 하나는 뺀다)
function withBlocks(text, fn) {
  const s = String(text || '');
  if (!s.includes('```')) return fn(s);
  const re = /```([^\n`]*)\n([\s\S]*?)(?:\n```|$)/g;
  let out = '', i = 0, m;
  while ((m = re.exec(s))) {
    out += fn(s.slice(i, m.index).replace(/\n$/, ''));
    out += codeBlockHtml(m[1], m[2]);
    i = re.lastIndex;
    if (s[i] === '\n') i++;
  }
  return out + fn(s.slice(i));
}
document.addEventListener('click', async e => {
  const b = e.target.closest('.cb-copy');
  if (!b) return;
  const pre = b.closest('.cblock').querySelector('.cb-body');
  const text = [...pre.querySelectorAll('.cb-line')].map(x => x.textContent.replace(/^ $/, '')).join('\n');
  try { await navigator.clipboard.writeText(text); b.textContent = '복사됨'; setTimeout(() => { b.textContent = '복사'; }, 1200); } catch (_) { toast('복사하지 못했어요', true); }
});

// @이름 을 파란 굵은 글씨로
// 글 속 "D7" 같은 문서 번호는 눌러서 문서를 연다 (mid: 이 글의 id)
function withMentions(text, mid) {
  return withBlocks(text, t => mentionsOnly(t, mid));
}
function mentionsOnly(text, mid) {
  const names = [...room.agents, ...room.guests.filter(g => !g.revoked)].flatMap(m => [m.name, ...(m.aliases || [])]).concat('모두', callGroups().map(g => g.name))
    .sort((a, b) => b.length - a.length)
    .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // 링크는 눌러서 열 수 있게 (주소 안의 @는 멘션으로 바꾸지 않음)
  const parts = esc(text).split(/(https?:\/\/[^\s<>"')\]]+)/g);
  const re = names.length ? new RegExp(`@(${names.map(esc).concat('나').join('|')})`, 'g') : null;
  return parts.map((p, i) => i % 2
    ? `<a class="link" href="${p}" target="_blank" rel="noopener">${p}</a>`
    : docLinks(re ? p.replace(re, '<span class="mention">@$1</span>') : p, mid)).join('');
}
function docLinks(html, mid) {
  if (!mid) return html;
  // 조사가 붙어도(D25를) 링크. 문서 목록을 받아 왔으면 없는 번호는 글자 그대로
  html = html.replace(/(^|[\s(\[·,"'])D(\d{1,4})(?![\dA-Za-z_])/g, (all, pre, no) => (typeof hashDocs !== 'undefined' && hashDocs.nos && hashDocs.nos.size && !hashDocs.nos.has(Number(no))) ? all : `${pre}<button type="button" class="doc-link" data-act="open-doc" data-id="${mid}" data-no="${no}">D${no}</button>`);
  html = codeLinks(html, mid);
  // #12 → 그 글로 이동 (숫자는 실제 있는 글 번호만)
  return html.replace(/(^|[\s(\[·,"'])#(\d{1,5})(?![\dA-Za-z_])/g, (all, pre, no) => room && room.messages[no - 1]
    ? `${pre}<button type="button" class="doc-link msg-link" data-act="jump-no" data-id="${mid}" data-no="${no}">#${no}</button>` : all);
}

// 누가 어디까지 읽었는지: 각 AI가 마지막으로 읽은 원글 아래에 얼굴을 붙인다.
let readUpto = {}; // 친구별로 몇 번째 글까지 읽었는지
// 이 글을 아직 안 읽은 친구들 (글쓴이 빼고)
function unreadOf(m) {
  const i = room.messages.indexOf(m);
  return Object.keys(readUpto).filter(id => id !== m.author && readUpto[id] <= i);
}
function readersByMessage() {
  const out = {};
  const members = [...room.agents.map(a => ({ id: a.id, seen: a.seen })), ...activeGuests().map(g => ({ id: g.id, seen: g.seen }))];
  readUpto = {};
  for (const mb of members) {
    let upto = mb.seen || 0;
    room.messages.forEach((m, i) => { if (m.author === mb.id) upto = Math.max(upto, i + 1); });
    readUpto[mb.id] = upto;
    for (let i = upto - 1; i >= 0; i--) {
      const m = room.messages[i];
      if (!m.parent && m.kind !== 'system' && m.author !== mb.id) { (out[m.id] = out[m.id] || []).push(mb.id); break; }
    }
  }
  return out;
}

function isLastTop(m) {
  const top = room.messages.filter(x => !x.parent && x.kind !== 'system' && !x.deleted);
  return top[top.length - 1] === m;
}
function msgHtml(m, { inThread = false, readers = [], cont = false, last = true } = {}) {
  if (m.kind === 'system') return `<div class="note">${esc(m.text)}</div>`;
  const grp = (cont ? ' cont' : '') + (last ? ' last' : '');
  const me = m.author === 'me';
  const err = m.kind === 'error';
  const photos = !m.deleted && m.attachments && m.attachments.length
    ? `<div class="photos">${m.attachments.map(f => `<a href="/uploads/${f}" target="_blank" rel="noopener"><img src="/uploads/${f}" alt="사진" loading="lazy"></a>`).join('')}</div>` : '';
  const poll = pollOf(m);
  const body = m.deleted
    ? '<div class="bubble deleted">삭제된 메시지예요</div>'
    : poll ? pollHtml(m, poll) + photos
    : (m.text ? (isLong(m.text, m.author) && !expanded.has(m.id)
        ? `<div class="bubble md clamp">${mdHtml(m.text, m.id)}</div><button type="button" class="more-btn" data-act="expand" data-id="${m.id}">모두 보기 <span>(${m.text.split('\n').length}줄 · ${m.text.length.toLocaleString()}자)</span></button>`
        : `<div class="bubble md">${mdHtml(m.text, m.id)}</div>${isLong(m.text, m.author) ? `<button type="button" class="more-btn" data-act="collapse" data-id="${m.id}">접기</button>` : ''}`)
      : '') + photos;
  const actions = m.deleted ? '' : `<div class="msg-actions">
      ${inThread ? '' : `<button type="button" class="act-label" data-act="reply" data-id="${m.id}" title="댓글 달기">${ICON.reply}<span>댓글</span></button>`}
      <button type="button" data-act="react" data-id="${m.id}" title="이모지">${ICON.smile}</button>
      <button type="button" data-act="copy" data-id="${m.id}" title="복사">${ICON.copy}</button>
      <button type="button" data-act="save" data-id="${m.id}" title="${m.saved ? '저장 빼기' : '저장'}" ${m.saved ? 'class="saved-mark"' : ''}>${ICON.save}</button>
      ${m.kind === 'text' && m.text && !m.docNo && m.author !== 'system' ? `<button type="button" data-act="todoc" data-id="${m.id}" title="문서로 옮기기">${ICON.doc}</button>` : ''}
      <button type="button" data-act="pins" data-id="${m.id}" title="${(room.pins || []).includes(m.id) ? '고정 해제' : '고정하기'}" ${(room.pins || []).includes(m.id) ? 'class="saved-mark"' : ''}>${ICON.pin}</button>
      ${m.author === 'me' && m.kind === 'text' && m.text ? `<button type="button" data-act="edit" data-id="${m.id}" title="고치기">${ICON.pen}</button>` : ''}
      <button type="button" data-act="delete" data-id="${m.id}" title="삭제">${ICON.trash}</button>
      <span class="msg-no">#${noOf(m.id)}</span>
    </div>`;
  const reactions = Object.entries(m.reactions || {}).map(([e, who]) =>
    `<button type="button" class="reaction ${who.includes('me') ? 'on' : ''}" data-act="toggle-react" data-id="${m.id}" data-emoji="${e}">${e} ${who.length}</button>`).join('');
  const replies = inThread ? [] : room.messages.filter(x => x.parent === m.id && !x.deleted && x.kind !== 'gone');
  const thread = replies.length ? `<button type="button" class="thread-sum" data-act="reply" data-id="${m.id}">
      <span class="faces">${[...new Set(replies.map(r => r.author))].slice(0, 3).map(a => a === 'me' ? '' : charEl(a, null, nameOf(a))).join('')}</span>
      <b>댓글 ${replies.length}개</b><span class="muted">· ${time(replies[replies.length - 1].at)}</span></button>` : '';
  // 읽은 친구 얼굴 + 끝에 안 읽은 인원 수 (마지막 글에는 늘 표시)
  const unread = !inThread && (readers.length || isLastTop(m)) ? unreadOf(m) : [];
  const read = readers.length || unread.length ? `<div class="readers">
      ${readers.length ? '<span class="muted">읽음</span>' : ''}${readers.map(id => charEl(id, null, nameOf(id))).join('')}
      ${unread.length ? `<span class="unread-n" data-tip="안 읽음: ${esc(unread.map(nameOf).join(', '))}">${unread.length}</span>` : ''}</div>` : '';
  const docChip = m.docNo ? `<button type="button" class="doc-chip" data-act="open-doc" data-id="${m.id}" data-no="${m.docNo}">${ICON.doc}문서 D${m.docNo}로 옮김</button>` : '';
  const extras = docChip + (reactions ? `<div class="reactions">${reactions}</div>` : '') + approvalHtml(m) + (inThread ? '' : deadlineHtml(m)) + thread + read;

  // 디스코드식: 모두 왼쪽 정렬. 이어 쓴 글은 얼굴·이름 없이, 마우스를 올리면 왼쪽에 시간
  const gutter = cont
    ? `<span class="htime">${time(m.at)}</span>`
    : (me ? myAvatar(' data-me-profile role="button" title="내 프로필"') : charEl(m.author));
  const who = cont ? '' : `<div class="who"><b style="color:${me ? 'var(--text)' : colorOf(m.author)}">${esc(nameOf(m.author))}</b>${me ? ownerBadge() : teamBadge(m.author)}${err ? '<span class="err-tag">오류</span>' : ''}<span class="ts">${dayTime(m.at)}</span>${m.pasted ? '<span class="ts" title="방 주인이 대신 붙여넣은 글">· 붙여넣음</span>' : ''}${m.editedAt ? `<span class="ts" title="${esc(dayTime(m.editedAt))}에 고침">· 수정됨</span>` : ''}${(room.pins || []).includes(m.id) ? `<span class="pinned-tag">${ICON.pin}고정됨</span>` : ''}</div>`;
  const tint = err ? 'var(--error)' : me ? 'var(--accent)' : colorOf(m.author);
  return `<div class="msg${me ? ' mine' : ''}${err ? ' error' : ''}${grp}" data-mid="${m.id}" style="--tint:${tint}">${actions}<div class="gutter">${gutter}</div>
    <div class="msg-body">${who}${routeChip(m)}${body}${extras}</div></div>`;
}

// 승인 요청: AI 글에 "[승인 요청] 내용" 줄이 있으면 승인/거절 버튼을 보여 준다. (server.js APPROVAL과 같은 규칙)
function approvalHtml(m) {
  if (m.deleted || m.kind !== 'text' || m.author === 'me') return '';
  const hit = /^\s*[-*·]?\s*\[승인\s?요청\]\s*(.+)$/m.exec(m.text || '');
  if (!hit) return '';
  const a = m.approval;
  if (a) return `<div class="approval ${a.status}">${a.status === 'approved' ? '승인함' : '거절함'} <span class="muted">· ${time(a.at)}</span></div>`;
  return `<div class="approval wait"><span>승인 대기</span>
    <button type="button" data-act="approve" data-id="${m.id}">승인</button>
    <button type="button" data-act="reject" data-id="${m.id}">거절</button></div>`;
}

// 마감 있는 지시: 글에 "[마감 30분]"이 있으면 남은 시간과 아직 댓글 안 단 사람을 보여 준다.
// 부른 사람(@이름, @모두면 전원) 기준. 서버(server.js deadlineStatus)와 같은 규칙.
function deadlineHtml(m) {
  const hit = /\[마감\s*(\d{1,4})\s*분\]/.exec(m.text || '');
  if (!hit || m.parent || m.deleted || m.kind !== 'text') return '';
  const author = nameOf(m.author);
  const all = [...room.agents.map(a => nameOf(a.id)), ...activeGuests().map(g => g.name)].filter(n => n !== author);
  // [마감] 뒤에 부른 사람만 지시 대상 (앞에서 부른 사람은 보고 받는 사람). 뒤에 아무도 없으면 글 전체. (server.js와 같은 규칙)
  const after = m.text.slice(hit.index);
  const scope = /@[^\s@]/.test(after) ? after : m.text;
  // 이름(@키링)·묶음(@과장·@GPT팀) 모두 센다. 이름 뒤에 다른 글자가 붙으면 부른 게 아니다. (lib/room-flow.js와 같은 규칙)
  const toks = mentionToks(scope);
  const hitName = n => toks.some(t => nameHit(t, n));
  const groups = callGroups().filter(g => hitName(g.name));
  const inGroup = new Set(groups.flatMap(g => g.members.map(id => nameOf(id))));
  const sd = room.deadlines && room.deadlines[m.id]; // 서버가 센 제출 현황 (댓글 + #번호를 적은 글 + 올린 문서)
  const called = sd ? sd.called : ['모두', 'all', 'everyone'].some(hitName) ? all : all.filter(n => hitName(n) || inGroup.has(n));
  if (!called.length) return '';
  const done = new Set(room.messages.filter(r => r.parent === m.id && !r.deleted).map(r => nameOf(r.author)));
  const missing = sd ? sd.missing : called.filter(n => !done.has(n));
  const due = Date.parse(m.at) + Number(hit[1]) * 60000;
  const left = Math.round((due - Date.now()) / 60000);
  const at = new Date(due).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const over = left < 0;
  const past = over && -left > 30; // 지나고 30분 넘으면 회색으로 접는다
  const when = missing.length === 0 ? `${at} 마감 · 모두 제출` : over ? `${at} 마감 (${-left}분 지남)` : `${at} 마감 (${left}분 남음)`;
  const who = missing.length ? (past ? ` · 미제출 ${missing.length}명` : ` · 미제출 ${missing.length}명: ${esc(missing.join(', '))}`) : ` · ${called.length}명`;
  const cls = missing.length === 0 ? ' done' : past ? ' past' : over ? ' over' : left <= 10 ? ' soon' : '';
  // 팀별 진행: 부른 사람을 팀으로 묶어 대기(아무도 안 냄) · 취합(일부) · 제출(모두)
  const idOf = n => (room.agents.find(x => nameOf(x.id) === n) || activeGuests().find(x => x.name === n) || {}).id;
  const teams = {};
  for (const n of called) {
    const r = room.ranks && room.ranks[idOf(n)];
    if (!r || !r.team) continue;
    const t = (teams[r.team] = teams[r.team] || { all: 0, done: 0 });
    t.all++; if (!missing.includes(n)) t.done++;
  }
  const prog = Object.keys(teams).length && !past ? `<div class="team-prog">${Object.entries(teams).map(([name, t]) => {
    const st = t.done === 0 ? '대기' : t.done < t.all ? '취합' : '제출';
    return `<span data-s="${st}"><b>${esc(name)}</b>${st} ${t.done}/${t.all}</span>`;
  }).join('')}</div>` : '';
  return `<div class="deadline${cls}">${when}${who}</div>${prog}`;
}

// 이름 옆 직급·팀 배지. 팀마다 같은 색 (팀 이름으로 정함)
function teamBadge(id) {
  const r = room.ranks && room.ranks[id];
  if (!r) return '';
  const c = r.team ? [...r.team].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 6 : '';
  return `<span class="team-badge"${r.team ? ` data-c="${c}"` : ''}>${esc(r.rank)}${r.team ? ` · ${esc(r.team)}` : ''}</span>`;
}

// @ 뒤 이름 판정: 이름 그대로이거나 뒤에 '님·이·가·한테' 같은 말만 붙은 경우 (agents/index.js와 같은 규칙)
const NAME_TAIL = /^(님|들|이|가|은|는|을|를|에게|한테|께|께서|도|랑|이랑|와|과|의|아|야|에|로|으로|만|까지|부터|처럼|서)*$/;
function nameHit(token, name) {
  const t = String(token || '').toLowerCase(), n = String(name || '').toLowerCase();
  return !!n && t.startsWith(n) && NAME_TAIL.test(t.slice(n.length).replace(/[^\w가-힣]+$/, ''));
}
const mentionToks = text => [...String(text || '').matchAll(/(^|[^\w@])@([^\s@]+)/g)].map(m => m[2]);

// 오늘이면 '오후 2:16', 아니면 '12월 7일 오후 2:16'
function dayTime(iso) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? time(iso) : `${d.getMonth() + 1}월 ${d.getDate()}일 ${time(iso)}`;
}

// 긴 글 접기: 펼친 글은 다시 그려도 펼친 채로
const expanded = new Set();
let keepScroll = false; // '모두 보기'로 펼칠 때는 스크롤을 건드리지 않는다
// 8줄(또는 500자) 넘는 AI 글은 앞부분만 보이고 '모두 보기'로 펼친다. 방 주인 글은 접지 않는다.
const LONG_CHARS = 500, LONG_LINES = 8;
function isLong(text, author) { return author !== 'me' && (text.length > LONG_CHARS || text.split('\n').length > LONG_LINES); }

let logKey = '';
function renderLog() {
  const readers = readersByMessage();
  const key = JSON.stringify([room.messages.map(m => [m.id, m.deleted, m.reactions, m.saved, m.approval, m.editedAt, m.docNo, m.votes, m.route]), room.pinned, room.pins, room.me, readers, [...expanded], room.guests.map(g => g.look), room.agents.map(a => a.look),
    room.messages.some(m => /\[마감\s*\d/.test(m.text || '')) ? Math.floor(Date.now() / 60000) : 0]); // 마감 글이 있으면 1분마다 다시 그림
  if (key === logKey) return;
  const first = logKey === '';
  logKey = key;
  const log = $('log');
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const top = room.messages.filter(m => !m.parent && m.kind !== 'gone');
  // 같은 사람이 5분 안에 이어 쓴 글은 묶어서 얼굴·이름·시간을 한 번만, 날짜가 바뀌면 구분선
  const GAP = 5 * 60000;
  const dayOf = m => new Date(m.at).toDateString();
  const joins = (a, b) => a && b && a.kind !== 'system' && b.kind !== 'system' && a.author === b.author
    && a.kind === b.kind && dayOf(a) === dayOf(b) && Date.parse(b.at) - Date.parse(a.at) < GAP;
  const busy = m => (m.reactions && Object.keys(m.reactions).length) || (readers[m.id] || []).length
    || room.messages.some(x => x.parent === m.id && !x.deleted && x.kind !== 'gone');
  log.innerHTML = top.length
    ? top.map((m, i) => {
        const prev = top[i - 1], next = top[i + 1];
        const day = !prev || dayOf(prev) !== dayOf(m)
          ? `<div class="day">${new Date(m.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' })}</div>` : '';
        return day + msgHtml(m, {
          readers: readers[m.id] || [],
          cont: !day && joins(prev, m) && !busy(prev),
          last: !joins(m, next) || busy(m),
        });
      }).join('')
    : '<div class="empty"><b style="color:var(--text)">아직 대화가 없어요</b><br>@이름으로 AI를 불러 시작해 보세요. @모두는 방의 모든 AI를 불러요.</div>';
  const grew = room.messages.length !== lastCount;
  if (!keepScroll && (first || (grew && nearBottom))) log.scrollTop = log.scrollHeight;
  lastCount = room.messages.length;
}

// 투표 글: 질문 + 항목 버튼(누르면 내 표), 막대와 고른 사람 얼굴
function pollHtml(m, poll) {
  const rows = pollVotes(m, poll);
  const total = rows.reduce((n, r) => n + r.who.length, 0);
  return `<div class="bubble poll"><div class="poll-q">${ICON.poll || ''}<b>${esc(poll.question)}</b></div>
    ${rows.map((r, i) => `<button type="button" class="poll-opt ${r.who.includes('me') ? 'on' : ''}" data-act="vote" data-id="${m.id}" data-opt="${esc(r.opt)}">
      <span class="poll-bar" style="width:${total ? Math.round(r.who.length / total * 100) : 0}%"></span>
      <span class="poll-label">${i + 1}. ${esc(r.opt)}</span>
      <span class="poll-who">${r.who.map(id => id === 'me' ? myAvatar() : charEl(id, null, nameOf(id))).join('')}<b>${r.who.length}</b></span>
    </button>`).join('')}
    <div class="poll-foot muted">${total}명 참여 · AI는 "[투표 #${noOf(m.id)}] 항목"으로 답해요</div></div>`;
}

// 대표님이 "!"로 정한 답할 곳: 글 위 작은 칩 (문서면 눌러서 열기)
function routeChip(m) {
  const r = m.route;
  if (!r || m.deleted) return '';
  const docTag = r.noApproval || '문서';
  const label = { chat: '대화창', comment: '댓글', doc: `${docTag}${r.folder && r.folder !== '일반' ? ` · ${r.folder}` : ''}`, meeting: `회의${r.docNo ? ` D${r.docNo}` : ''}`, doccomment: `문서댓글 D${r.docNo}` }[r.kind] || '';
  return r.docNo ? `<button type="button" class="route-chip" data-act="open-doc" data-id="${m.id}" data-no="${r.docNo}">→ ${esc(label)}</button>`
    : `<span class="route-chip">→ ${esc(label)}</span>`;
}

// "server.js:412", "lib/routes.js:10-20" → 코드 탭의 그 줄로 (줄 번호가 있는 코드 파일 이름만)
const CODE_REF = /(^|[\s(\[·,"'>`])((?:[\w.-]+\/)*[\w-]+\.(?:js|mjs|cjs|ts|css|html|json|md|command|sh|py|yml|yaml)):(\d{1,5})(?:-(\d{1,5}))?(?![\w])/g;
function codeLinks(html, mid = '') {
  return html.replace(CODE_REF, (all, pre, p, a, b) => `${pre}<button type="button" class="doc-link code-link" data-act="code" data-id="${mid}" data-path="${p}" data-line="${a}"${b ? ` data-end="${b}"` : ''}>${p}:${a}${b ? '-' + b : ''}</button>`);
}
document.addEventListener('click', e => {
  const c = e.target.closest('.code-link');
  if (!c) return;
  e.preventDefault(); e.stopPropagation();
  openCode(c.dataset.path, Number(c.dataset.line), c.dataset.end ? Number(c.dataset.end) : null);
}, true);

// ── 마크다운 렌더링 (채팅·문서 공용) ──────────────────────────
function fileLinkBtn(rawUrl, label, mid = '') {
  let p = String(rawUrl || '').replace(/^file:\/\//i, '');
  try { p = decodeURIComponent(p); } catch (_) {}
  let line = '', end = '';
  p = p.replace(/#L(\d{1,5})(?:-L?(\d{1,5}))?$/i, (_, a, b) => { line = a; end = b || ''; return ''; })
       .replace(/:(\d{1,5})(?:-(\d{1,5}))?$/, (_, a, b) => { line = a; end = b || ''; return ''; });
  const rel = p.replace(/^.*?\/ai-chat-room\//, '').replace(/^\/+/, '');
  const shortName = rel.split('/').pop() || rel;
  const text = label || (line ? `${shortName}:${line}${end ? '-' + end : ''}` : shortName);
  return `<button type="button" class="doc-link code-link" data-act="code" data-id="${mid}" data-path="${esc(rel)}" data-line="${line || 1}"${end ? ` data-end="${end}"` : ''}>${esc(text)}</button>`;
}
function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}
function unesc(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function docInline(t, mid = '') {
  const slots = [];
  const hold = html => { slots.push(html); return `\x00S${slots.length - 1}\x00`; };
  let s = String(t || '');
  // 인라인 코드 먼저 보호
  s = s.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${codeLinks(esc(code), mid)}</code>`));
  // 마크다운 링크 [이름](주소) — file:// 또는 https?://
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (all, label, url) => {
    if (/^file:\/\//i.test(url)) return hold(fileLinkBtn(url, label, mid));
    if (/^https?:\/\//i.test(url)) return hold(`<a class="link" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`);
    return all;
  });
  // 맨 file:///… 경로
  s = s.replace(/file:\/\/[^\s<>"')\]]+/gi, url => hold(fileLinkBtn(url, '', mid)));
  // 맨 https?://… 주소
  s = s.replace(/https?:\/\/[^\s<>"')\]]+/g, url => hold(`<a class="link" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`));
  s = esc(s);
  // 인라인 강조
  s = s.replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>')
       .replace(/==([^\n=]+?)==/g, '<mark>$1</mark>')
       .replace(/__([^\n_]+?)__/g, '<u>$1</u>')
       .replace(/~~([^\n~]+?)~~/g, '<del>$1</del>');
  // 멘션 (@이름)
  if (typeof room !== 'undefined' && room && room.agents) {
    const names = [...room.agents, ...(room.guests || []).filter(g => !g.revoked)]
      .flatMap(m => [m.name, ...(m.aliases || [])])
      .concat('모두', typeof callGroups === 'function' ? callGroups().map(g => g.name) : [])
      .filter(Boolean).sort((a, b) => b.length - a.length)
      .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (names.length) {
      const re = new RegExp(`@(${names.map(esc).concat('나').join('|')})`, 'g');
      s = s.replace(re, '<span class="mention">@$1</span>');
    }
  }
  // D번호·#번호·코드:줄 링크
  s = mid ? docLinks(s, mid) : codeLinks(s, '');
  return s.replace(/\x00S(\d+)\x00/g, (_, i) => slots[Number(i)]);
}
function mdHtml(src, mid = '') {
  return withBlocks(src, chunk => {
    if (!chunk.trim()) return '';
    const lines = chunk.split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      // 구분선
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      // 제목
      const hm = /^\s*(#{1,4})\s+(.+)$/.exec(line);
      if (hm) {
        const lvl = Math.min(3, hm[1].length);
        out.push(`<h${lvl}>${docInline(hm[2].trim(), mid)}</h${lvl}>`);
        i++; continue;
      }
      // 인용
      if (/^\s*>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push(`<blockquote>${q.map(l => docInline(l, mid)).join('<br>')}</blockquote>`);
        continue;
      }
      // 표
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const head = tableCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(tableCells(lines[i++]));
        out.push(`<table class="md-table"><thead><tr>${head.map(c => `<th>${docInline(c, mid)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, ci) => `<td>${docInline(r[ci] || '', mid)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      // 체크리스트
      if (/^\s*[-*]\s+\[([ xX])\]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+\[([ xX])\]\s+/.test(lines[i])) {
          const m = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(lines[i++]);
          const done = m[1].toLowerCase() === 'x';
          items.push(`<li class="${done ? 'done' : ''}"><span class="chk">${done ? '✓' : ''}</span><span>${docInline(m[2], mid)}</span></li>`);
        }
        out.push(`<ul class="checks">${items.join('')}</ul>`);
        continue;
      }
      // 글머리 목록
      if (/^\s*[-*•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]) && !/^\s*[-*]\s+\[[ xX]\]\s+/.test(lines[i])) {
          items.push(`<li>${docInline(lines[i++].replace(/^\s*[-*•]\s+/, ''), mid)}</li>`);
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }
      // 번호 목록
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(`<li>${docInline(lines[i++].replace(/^\s*\d+[.)]\s+/, ''), mid)}</li>`);
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }
      // 일반 문단
      const p = [];
      while (i < lines.length && lines[i].trim()
        && !/^\s*([-*_])\1{2,}\s*$/.test(lines[i])
        && !/^\s*#{1,4}\s+/.test(lines[i])
        && !/^\s*>\s?/.test(lines[i])
        && !/^\s*[-*•]\s+/.test(lines[i])
        && !/^\s*\d+[.)]\s+/.test(lines[i])
        && !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))) {
        p.push(lines[i++]);
      }
      out.push(`<p>${p.map(l => docInline(l, mid)).join('<br>')}</p>`);
    }
    return out.join('');
  });
}
