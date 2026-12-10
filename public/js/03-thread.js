// ── 보기 전환: 대화 / 댓글 모아 보기 / 나를 부른 글 ──
let view = 'chat';
let viewKey = '';
const threadSeen = () => (ui.threadSeen = ui.threadSeen || {})[ROOM] || {}; // 스레드별로 이 기기에서 본 댓글 수
function setView(v) {
  view = v;
  document.body.classList.toggle('view-threads', v === 'threads');
  document.body.classList.toggle('view-mentions', v === 'mentions' || v === 'collect');
  document.querySelectorAll('#view-tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('threads-view').hidden = v === 'chat';
  viewKey = '';
  renderViews();
  renderCalls();
  if (v === 'chat') $('log').scrollTop = $('log').scrollHeight;
}
$('form').addEventListener('submit', () => { if (view !== 'chat') setView('chat'); }); // 대화에 글을 쓰면 대화 보기로
$('view-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view); });
function mentionsMe(m) { return m.author !== 'me' && !m.deleted && m.kind === 'text' && /@(나|모두|all|everyone)(?![\w가-힣])/i.test(m.text || ''); }
function threadList() {
  return room.messages.filter(m => !m.parent && m.kind !== 'gone').map(m => {
    const replies = room.messages.filter(r => r.parent === m.id && !r.deleted && r.kind !== 'gone');
    return { m, replies, lastAt: replies.length ? replies[replies.length - 1].at : null };
  }).filter(t => t.replies.length).sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}
function renderViews() {
  const threads = threadList();
  const seen = threadSeen();
  const newCount = threads.filter(t => t.replies.length > (seen[t.m.id] || 0)).length;
  $('cnt-threads').textContent = newCount ? newCount : threads.length ? '' : '';
  $('cnt-threads').style.color = newCount ? '' : 'var(--muted)';
  if (!newCount) $('cnt-threads').textContent = threads.length || '';
  const mentions = room.messages.filter(mentionsMe);
  const unreadM = unreadCalls();
  $('cnt-mentions').textContent = unreadM.length || ''; // 배지는 안 읽은 호출 수 하나만
  $('cnt-mentions').style.color = '';
  if (view === 'chat') return;
  const key = JSON.stringify([view, ROOM, room.messages.length, threads.map(t => [t.m.id, t.replies.length, t.m.deleted]), mentions.map(m => m.id), seen, unreadM.map(m => m.id), inboxTab]);
  if (key === viewKey) return;
  viewKey = key;
  const head = m => `<div class="tl-head" style="--c:${m.author === 'me' ? 'var(--text)' : colorOf(m.author)}"><b>${esc(nameOf(m.author))}</b> · #${noOf(m.id)} · ${whenLabel(m.at)}</div>`;
  const face = m => m.author === 'me' ? '<span class="char" style="width:32px;height:32px"></span>' : charEl(m.author);
  if (view === 'collect') {
    // 사진·링크만 모아 보기
    const photos = room.messages.filter(m => !m.deleted && m.attachments && m.attachments.length)
      .flatMap(m => m.attachments.map(f => ({ f, m }))).reverse();
    const links = [];
    const seenUrl = new Set();
    for (const m of [...room.messages].reverse()) {
      if (m.deleted || m.kind !== 'text') continue;
      for (const u of (m.text || '').match(/https?:\/\/[^\s<>"')\]]+/g) || []) {
        if (seenUrl.has(u)) continue;
        seenUrl.add(u);
        links.push({ u, m });
      }
    }
    $('threads-view').innerHTML = `<div class="col-sec"><h4>사진 ${photos.length}</h4>${photos.length
        ? `<div class="gallery">${photos.map(({ f, m }) => `<figure><a href="/uploads/${f}" target="_blank" rel="noopener" title="${esc(nameOf(m.author))} · ${esc(whenLabel(m.at))}"><img src="/uploads/${f}" alt="" loading="lazy"></a><figcaption>${esc(nameOf(m.author))} · ${esc(whenLabel(m.at))}</figcaption></figure>`).join('')}</div>`
        : '<div class="muted" style="font-size:13.5px">이 방에 올라온 사진이 없어요. 입력창의 + 에서 사진을 보낼 수 있어요.</div>'}</div>
      <div class="col-sec"><h4>링크 ${links.length}</h4>${links.length
        ? `<div class="link-grid">${links.map(({ u, m }) => { const host = u.replace(/^https?:\/\//, '').split(/[/?#]/)[0]; return `<div class="link-item"><b class="lk-host">${esc(host)}</b><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\//, '').slice(0, 90))}</a>
            <small>${esc(nameOf(m.author))} · #${noOf(m.id)} · ${esc(whenLabel(m.at))} · <a href="#" data-jump-chat="${m.id}" style="font-weight:400">대화에서 보기</a></small></div>`; }).join('')}</div>`
        : '<div class="muted" style="font-size:13.5px">이 방에 올라온 링크가 없어요.</div>'}</div>`;
    return;
  }
  if (view === 'threads') {
    $('threads-view').innerHTML = threads.length ? threads.map(({ m, replies }) => {
      const last = replies[replies.length - 1];
      const fresh = replies.length > (seen[m.id] || 0);
      const who = [...new Set(replies.map(r => r.author))].filter(a => a !== 'me').slice(0, 4);
      return `<div class="tl-item" data-thread="${m.id}">${face(m)}<div style="min-width:0">${head(m)}
        <div class="tl-text">${m.deleted ? '<span class="muted">삭제된 메시지예요</span>' : withMentions(m.text || '(사진)')}</div>
        <div class="tl-last"><b>${esc(nameOf(last.author))}</b>: ${esc((last.text || '(사진)').slice(0, 120))}</div>
        <div class="tl-meta">${fresh ? '<span class="new" title="새 댓글"></span>' : ''}<span class="faces">${who.map(a => charEl(a, null, nameOf(a))).join('')}</span>댓글 ${replies.length}개 <span class="muted" style="font-weight:400">· ${time(last.at)}</span></div>
      </div></div>`;
    }).join('') : `<div class="tl-empty"><b style="color:var(--text)">아직 댓글이 없어요</b><br>대화에서 메시지에 마우스를 올리고 <b>댓글</b>을 누르면 그 글에 댓글을 달 수 있어요. 휴대폰은 메시지를 한 번 누르면 나와요.<br>댓글은 그 글 아래로 모여서, 대화창이 어지러워지지 않아요.</div>`;
  } else {
    // 3-2 받은편지함: 안 읽은 호출만. 확인하면 '지난 호출'로 옮겨 간다
    const unreadIds = new Set(unreadM.map(m => m.id));
    const past = mentions.filter(m => !unreadIds.has(m.id)).reverse();
    const list = inboxTab === 'past' ? past : [...unreadM].reverse();
    const line = m => (m.deleted ? '삭제된 메시지예요' : (m.text || '(사진)')).replace(/\s+/g, ' ').trim();
    const tabs = `<div class="inbox-tabs"><button type="button" data-inbox="new" class="${inboxTab === 'new' ? 'on' : ''}">안 읽음 <b>${unreadM.length || ''}</b></button><button type="button" data-inbox="past" class="${inboxTab === 'past' ? 'on' : ''}">지난 호출</button>
      ${inboxTab === 'new' && unreadM.length > 1 ? '<button type="button" class="ghost small round inbox-all" data-inbox="all">모두 확인</button>' : ''}</div>`;
    $('threads-view').innerHTML = tabs + (list.length ? `<div class="inbox">${list.map(m => `<div class="ib-item">${face(m)}
        <div class="ib-main" data-jump-chat="${m.id}">${head(m)}<div class="ib-line">${esc(line(m).slice(0, 140))}</div></div>
        <div class="ib-act">${m.deleted ? '' : `<button type="button" class="ghost small round" data-ib-reply="${m.id}">답하기</button>`}${inboxTab === 'new' ? `<button type="button" class="ghost small round" data-ib-seen="${m.id}">확인</button>` : ''}</div></div>`).join('')}</div>`
      : inboxTab === 'new'
        ? `<div class="tl-empty inbox-done"><b style="color:var(--text)">모두 확인했어요</b><br>AI가 <b>@나</b>나 <b>@모두</b>로 부르면 여기 모여요.</div>`
        : '<div class="tl-empty">지난 호출이 없어요.</div>');
  }
}
let inboxTab = 'new';
$('threads-view').addEventListener('click', e => {
  const ib = e.target.closest('[data-inbox]');
  if (ib) {
    if (ib.dataset.inbox === 'all') markCalls(unreadCalls().map(m => m.id)).then(() => { viewKey = ''; renderViews(); });
    else { inboxTab = ib.dataset.inbox; viewKey = ''; renderViews(); }
    return;
  }
  const rp = e.target.closest('[data-ib-reply]');
  if (rp) { const id = rp.dataset.ibReply; markCalls([id]); const m = room.messages.find(x => x.id === id); openThread((m && m.parent) || id); return; }
  const sn = e.target.closest('[data-ib-seen]');
  if (sn) { markCalls([sn.dataset.ibSeen]); viewKey = ''; renderViews(); return; }
  const t = e.target.closest('[data-thread]');
  if (t) return openThread(t.dataset.thread);
  const j = e.target.closest('[data-jump-chat]');
  if (j) { e.preventDefault(); setView('chat'); jumpTo(j.dataset.jumpChat); }
});

// ── 댓글 스레드 ──
let threadKey = '';
function renderThread() {
  const parent = threadId && room.messages.find(m => m.id === threadId);
  document.body.classList.toggle('thread-open', !!parent);
  if (!parent) return;
  if (threadId && (room.messages.find(m => m.id === threadId) || {}).kind === 'gone') threadId = null;
  // 입력칸 위에 어느 글에 다는지 한 줄로
  const first = parent.deleted ? '지워진 글이에요' : (parent.text || '(사진)').replace(/\s+/g, ' ').trim();
  $('thread-ctx').innerHTML = `<b>#${noOf(parent.id)} ${esc(nameOf(parent.author))}</b> ${esc(first.length > 50 ? first.slice(0, 50) + '…' : first)}에 댓글`;
  const replies = room.messages.filter(m => m.parent === threadId && m.kind !== 'gone');
  const dl = room.deadlines && room.deadlines[threadId];
  const key = JSON.stringify([threadId, parent.deleted, parent.reactions, parent.saved, parent.editedAt, dl || null, replies.map(r => [r.id, r.deleted, r.reactions, r.saved, r.editedAt]), room.agents.map(a => a.status)]);
  if (key === threadKey) return;
  const grew = threadKey.split('"').length !== key.split('"').length;
  threadKey = key;
  $('thread-title').textContent = `#${noOf(threadId)} 댓글`;
  const seenMap = (ui.threadSeen = ui.threadSeen || {})[ROOM] = threadSeen();
  const live = replies.filter(r => !r.deleted).length;
  if (seenMap[threadId] !== live) { seenMap[threadId] = live; saveUi(); viewKey = ''; }
  // 원글은 댓글 목록 위 고정 칸에 (4줄까지, 펼치기). 스크롤은 댓글 목록 하나만
  const longOrigin = (parent.text || '').split('\n').length > 4 || (parent.text || '').length > 160 || (parent.attachments || []).length;
  $('thread-origin').classList.toggle('folded', !!longOrigin && !originOpen);
  const hadOpen = expanded.has(parent.id); expanded.add(parent.id); // 원글 칸은 자기 '펼치기'로만 접는다
  const originHtml = msgHtml(parent, { inThread: true });
  if (!hadOpen) expanded.delete(parent.id);
  let dlEvHtml = '';
  if (dl && (dl.counts || dl.evidence)) {
    const c = dl.counts || {};
    const parts = [
      c.comment && `댓글 ${c.comment}`,
      c.msg && `글 ${c.msg}`,
      c.doc && `문서 ${c.doc}`,
      c.docComment && `문서 댓글 ${c.docComment}`,
    ].filter(Boolean);
    const entries = Object.entries(dl.evidence || {});
    if (parts.length || entries.length) {
      const chips = entries.map(([who, items]) => {
        const links = items.map(it => it.docNo
          ? `<button type="button" class="dl-ev-chip" data-act="open-doc" data-no="${it.docNo}" data-id="${parent.id}">${esc(it.label)}</button>`
          : `<button type="button" class="dl-ev-chip" data-act="jump-no" data-no="${it.no}" data-id="${parent.id}">${esc(it.label)}</button>`
        ).join('');
        return `<span class="dl-ev-who"><b>${esc(who)}</b> ${links}</span>`;
      }).join('');
      dlEvHtml = `<div class="dl-evidence">${parts.length ? `<div class="dl-ev-sum">제출로 센 곳: ${esc(parts.join(' · '))}</div>` : ''}${chips ? `<div class="dl-ev-list">${chips}</div>` : ''}</div>`;
    }
  }
  $('thread-origin').innerHTML = originHtml + dlEvHtml
    + (longOrigin ? `<button type="button" class="origin-toggle" data-origin-toggle>${originOpen ? '접기' : '펼치기'}</button>` : '');
  $('thread-log').innerHTML = `<div class="thread-divider">댓글 ${replies.filter(r => !r.deleted).length}개</div>`
    + replies.map(r => msgHtml(r, { inThread: true })).join('');
  const thinking = room.agents.filter(a => a.status === 'thinking').map(a => a.name);
  $('thread-typing').innerHTML = thinking.length ? `<span class="dots"><i></i><i></i><i></i></span>${esc(thinking.join(', '))} 답하는 중` : '';
  if (grew && !keepScroll) $('thread-log').scrollTop = $('thread-log').scrollHeight;
}
let originOpen = false;
$('thread-origin').addEventListener('click', e => {
  if (e.target.closest('[data-origin-toggle]')) {
    originOpen = !originOpen; threadKey = ''; renderThread();
    return;
  }
  if (e.target.closest('button[data-act]')) onMessageAction(e);
});
function openThread(id) {
  originOpen = false;
  document.body.classList.remove('notes-open');
  threadId = id;
  threadKey = '';
  renderThread();
  $('thread-log').scrollTop = $('thread-log').scrollHeight;
  $('thread-input').focus();
}
$('thread-close').addEventListener('click', () => { threadId = null; renderThread(); });

// 메시지 위 도구 (댓글·이모지·복사·삭제) — 대화창과 댓글창 모두
async function onMessageAction(e) {
  const t = e.target.closest('button[data-act]');
  if (!t) {
    // 휴대폰(마우스 올리기가 없는 화면): 메시지를 누르면 도구가 나타난다
    const msg = e.target.closest('.msg');
    if (msg && window.matchMedia('(hover: none)').matches) {
      document.querySelectorAll('.msg.show').forEach(x => x !== msg && x.classList.remove('show'));
      msg.classList.toggle('show');
    }
    return;
  }
  const m = room.messages.find(x => x.id === t.dataset.id);
  if (!m) return;
  const act = t.dataset.act;
  if (act === 'jump-no') { const x = room.messages[Number(t.dataset.no) - 1]; if (x) jumpTo(x.id); return; }
  if (act === 'vote') {
    const res = await postJson(`/api/rooms/${ROOM}/messages/${m.id}/vote`, { option: t.dataset.opt });
    if (res.error) return toast(res.error, true);
    return render(res);
  }
  if (act === 'reply') return openThread(m.parent || m.id);
  if (act === 'react') return openEmoji(t, m.id);
  if (act === 'expand' || act === 'collapse') {
    if (act === 'expand') expanded.add(m.id); else expanded.delete(m.id);
    // 펼쳐도 지금 보던 자리에 그대로 (맨 아래로 끌려가지 않게)
    const el = t.closest('.msg'), box = t.closest('#log, #thread-log');
    const before = el && box ? el.getBoundingClientRect().top : 0;
    keepScroll = true;
    logKey = threadKey = 'x';
    renderLog(); renderThread();
    keepScroll = false;
    const again = box && box.querySelector(`[data-mid="${m.id}"]`);
    if (again) box.scrollTop += again.getBoundingClientRect().top - before;
    return;
  }
  if (act === 'todoc') return toDocModal(m);
  if (act === 'edit') return editModal(m);
  if (act === 'open-doc') { openDocs(); return openDoc(t.dataset.no); }
  if (act === 'save') {
    render(await postJson(`/api/rooms/${ROOM}/messages/${m.id}/save`));
    return toast(m.saved ? '저장에서 뺐어요' : '저장했어요. 방 노트 › 저장에서 볼 수 있어요');
  }
  if (act === 'approve' || act === 'reject') {
    const ok = act === 'approve';
    const preview = (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    openModal(`<h4>${ok ? '요청을 승인할까요?' : '요청을 거절할까요?'}</h4>
      <p class="muted">${esc(nameOf(m.author))}: ${esc(preview)}</p>
      <div class="modal-actions">
        <button type="button" class="ghost" data-modal="cancel">취소</button>
        <button type="button" class="${ok ? 'primary' : 'danger'}" id="approval-ok">${ok ? '승인' : '거절'}</button>
      </div>`);
    $('approval-ok').addEventListener('click', async () => {
      closeModal();
      render(await postJson(`/api/rooms/${ROOM}/approvals`, { id: m.id, decision: act }));
      toast(ok ? '승인했어요. AI들에게 알려 줬어요' : '거절했어요. AI들에게 알려 줬어요');
    });
    return;
  }
  if (act === 'pins') {
    const off = (room.pins || []).includes(m.id);
    render(await postJson(`/api/rooms/${ROOM}/pins`, { id: m.id }));
    return toast(off ? '고정을 풀었어요' : '고정했어요. 위쪽 핀 아이콘에서 모아 볼 수 있어요');
  }
  if (act === 'pin') {
    const off = room.pinned === m.id;
    render(await postJson(`/api/rooms/${ROOM}/pin`, { id: off ? null : m.id }));
    return toast(off ? '공지를 내렸어요' : '공지로 올렸어요');
  }
  if (act === 'toggle-react') return render(await postJson(`/api/rooms/${ROOM}/messages/${m.id}/react`, { emoji: t.dataset.emoji }));
  if (act === 'copy') {
    try { await navigator.clipboard.writeText(m.text); toast('메시지를 복사했어요'); }
    catch (_) { toast('복사하지 못했어요', true); }
    return;
  }
  if (act === 'delete') {
    return openModal(`
      <h4>메시지 지우기</h4>
      <p>#${noOf(m.id)} ${esc(nameOf(m.author))}의 메시지를 어떻게 지울까요? 어느 쪽이든 AI들은 더는 읽지 않아요.</p>
      <div class="profile-actions">
        <button type="button" data-modal="delete-msg" data-id="${m.id}">삭제 표시 남기기 <small>"삭제된 메시지예요"로 자리가 남아요</small></button>
        <button type="button" class="danger" data-modal="wipe-msg" data-id="${m.id}">완전히 지우기 <small>대화창에서 흔적 없이 사라져요${m.parent ? '' : ' · 달린 댓글도 함께'} · 되돌릴 수 없어요</small></button>
      </div>
      <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button></div>`);
  }
}
$('log').addEventListener('click', onMessageAction);
$('thread-log').addEventListener('click', onMessageAction);

// 이모지 고르기
function openEmoji(btn, id) {
  const pop = $('emoji-pop');
  pop.dataset.id = id;
  pop.innerHTML = REACTIONS.map(e => `<button type="button" data-emoji="${e}">${e}</button>`).join('');
  pop.hidden = false;
  const r = btn.getBoundingClientRect();
  pop.style.top = `${Math.max(8, r.top - pop.offsetHeight - 6)}px`;
  pop.style.left = `${Math.min(window.innerWidth - pop.offsetWidth - 8, Math.max(8, r.left - pop.offsetWidth / 2))}px`;
}
$('emoji-pop').addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t) return;
  $('emoji-pop').hidden = true;
  render(await postJson(`/api/rooms/${ROOM}/messages/${$('emoji-pop').dataset.id}/react`, { emoji: t.dataset.emoji }));
});
document.addEventListener('mousedown', e => {
  if (!$('emoji-pop').hidden && !e.target.closest('#emoji-pop') && !e.target.closest('[data-act="react"]')) $('emoji-pop').hidden = true;
});
