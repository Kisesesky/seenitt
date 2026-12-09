// ── 방 노트: 할 일 · 예약 · 기억 ─────────────────────────
let notesTab = 'todos';
let notesKey = '';
function toggleNotes(open) {
  document.body.classList.toggle('notes-open', open);
  if (open) document.body.classList.remove('friends-open');
  if (open) { threadId = null; renderThread(); notesKey = ''; renderNotes(); renderWork(); }
}
$('notes-toggle').addEventListener('click', () => {
  const open = !document.body.classList.contains('notes-open');
  // 진행 중이거나 멈춘 일이 있으면 '작업' 탭부터 보여 준다
  if (open && !$('work-badge').hidden) document.querySelector('#notes-tabs button[data-tab="work"]').click();
  toggleNotes(open);
});
$('notes-close').addEventListener('click', () => toggleNotes(false));
$('notes-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  notesTab = b.dataset.tab;
  document.querySelectorAll('#notes-tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-pane]').forEach(x => { x.hidden = x.dataset.pane !== notesTab; });
  renderWork();
});

// ── 작업 현황 ──
function minsSince(iso) { return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000)); }
function workState(t) {
  if (t.state === 'waiting') return ['차례를 기다리는 중', ''];
  if (t.state === 'running') return t.slow
    ? [`${minsSince(t.startedAt)}분째 일하는 중 · 오래 걸려요`, 'bad']
    : [`일하는 중 · ${minsSince(t.startedAt) ? minsSince(t.startedAt) + '분째' : '방금 시작'}`, 'live'];
  if (t.state === 'done') return [`끝났어요 · ${ago(t.endedAt)}`, ''];
  if (t.state === 'failed') return [`못 했어요 · ${t.error || ''}`, 'bad'];
  if (t.state === 'stopped') return [`멈췄어요 · ${ago(t.endedAt)}`, ''];
  if (t.state === 'waiting-guest') return t.quiet
    ? [`30분 넘게 소식이 없어요${t.read ? ' (읽기는 했어요)' : ' (아직 안 읽음)'}`, 'bad']
    : [t.read ? `읽었어요 · 답 기다리는 중 (${minsSince(t.queuedAt)}분째)` : `아직 안 읽음 · ${minsSince(t.queuedAt)}분째`, 'live'];
  return [t.state, ''];
}
function workItem(t) {
  const [label, cls] = workState(t);
  let btns = '';
  if (t.state === 'waiting' || t.state === 'running') btns = `<button type="button" class="ghost small" data-work="stop" data-id="${t.id}">그만하기</button>`;
  else if ((t.state === 'failed' || t.state === 'stopped') && !t.retried) btns = `<button type="button" class="ghost small" data-work="retry" data-id="${t.id}">다시 하기</button>`;
  else if (t.guest) btns = `<button type="button" class="ghost small" data-work="profile" data-id="${t.agent}">확인 주기</button>`;
  return `<div class="work-item">${charEl(t.agent)}
    <div><b style="font-size:13px">${esc(t.name)}</b>${t.lead ? ' <span class="muted" style="font-size:11px">팀장</span>' : ''}
      <div class="what">${esc(t.what || '(이어서 답하기)')}</div>
      <div class="state ${cls}">${esc(label)}</div></div>
    <div class="btns">${btns}</div></div>`;
}
function renderWork() {
  const list = room.tasks || [];
  const active = list.filter(t => ['waiting', 'running', 'waiting-guest'].includes(t.state));
  const warn = list.some(t => t.slow || t.quiet || (t.state === 'failed' && !t.retried && minsSince(t.endedAt) < 30));
  $('cnt-work').textContent = active.length || '';
  $('work-badge').hidden = !active.length && !warn;
  $('work-badge').textContent = active.length || '!';
  $('work-badge').classList.toggle('warn', warn);
  if (!document.body.classList.contains('notes-open') || notesTab !== 'work') return;
  const done = list.filter(t => !active.includes(t)).reverse();
  $('work-list').innerHTML = (active.length ? '<div class="work-sub">진행 중</div>' + active.map(workItem).join('') : '<div class="muted hint">지금 하고 있는 일이 없어요.</div>')
    + (done.length ? '<div class="work-sub">최근</div>' + done.map(workItem).join('') : '');
  $('work-clear').hidden = !done.length;
}
$('work-list').addEventListener('click', async e => {
  const b = e.target.closest('button[data-work]');
  if (!b) return;
  if (b.dataset.work === 'profile') return openProfile(b.dataset.id);
  b.disabled = true;
  render(await postJson(`/api/rooms/${ROOM}/tasks/${b.dataset.id}/${b.dataset.work}`));
  toast(b.dataset.work === 'stop' ? '그만하라고 했어요' : '다시 시작했어요');
});
$('work-clear').addEventListener('click', async () => render(await postJson(`/api/rooms/${ROOM}/tasks/clear`)));

function whoLabel(id) {
  if (!id || id === 'me') return '<span>나</span>';
  return `${charEl(id)}<span>${esc(nameOf(id))}</span>`;
}
function whenLabel(iso) {
  return new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

function renderNotes() {
  const todos = room.todos || [], schedules = room.schedules || [], memories = room.memories || [];
  $('cnt-todos').textContent = todos.filter(t => !t.done).length || '';
  $('cnt-schedules').textContent = schedules.filter(s => s.nextAt).length || '';
  $('cnt-memories').textContent = memories.length || '';
  if (!document.body.classList.contains('notes-open')) return;
  const key = JSON.stringify([todos, schedules, memories, room.agents.map(a => a.id), activeGuests().map(g => g.id)]);
  if (key === notesKey) return;
  notesKey = key;

  const sumSel = $('summary-agent');
  const sumPrev = sumSel.value;
  sumSel.innerHTML = room.agents.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
  if (sumPrev) sumSel.value = sumPrev;
  renderSearch();
  const sel = $('todo-assignee');
  const prev = sel.value;
  sel.innerHTML = '<option value="">맡을 친구 없음</option>'
    + [...room.agents, ...activeGuests()].map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  sel.value = prev;

  const open = todos.filter(t => !t.done), done = todos.filter(t => t.done);
  $('todo-list').innerHTML = [...open, ...done].map(t => `
    <div class="note-item ${t.done ? 'done' : ''}">
      <input type="checkbox" data-todo="${t.id}" ${t.done ? 'checked' : ''}>
      <div><div class="txt">${withMentions(t.text)}</div>
        <div class="meta">${t.assignee ? `맡은 친구 ${whoLabel(t.assignee)} · ` : ''}적은 사람 ${whoLabel(t.by)}</div></div>
      <button type="button" class="x" data-del-todo="${t.id}" title="지우기">×</button>
    </div>`).join('') || '<div class="muted hint">아직 할 일이 없어요.</div>';

  const repeatName = { none: '한 번', daily: '매일', weekly: '매주' };
  $('sch-list').innerHTML = [...schedules].sort((a, b) => (a.nextAt ? Date.parse(a.nextAt) : Infinity) - (b.nextAt ? Date.parse(b.nextAt) : Infinity)).map(s => `
    <div class="note-item ${s.nextAt ? '' : 'done'}">
      <div><div class="txt">${withMentions(s.text)}</div>
        <div class="meta"><span class="when">${s.nextAt ? whenLabel(s.nextAt) : '보냄'}</span> · ${repeatName[s.repeat] || '한 번'}${s.lastRunAt ? ` · 마지막 ${whenLabel(s.lastRunAt)}` : ''}</div></div>
      <button type="button" class="x" data-del-sch="${s.id}" title="지우기">×</button>
    </div>`).join('') || '<div class="muted hint">예약한 메시지가 없어요.</div>';

  $('mem-list').innerHTML = memories.map(m => `
    <div class="note-item">
      <div><div class="txt">${esc(m.text)}</div><div class="meta">${whoLabel(m.by)} · ${whenLabel(m.createdAt)}</div></div>
      <button type="button" class="x" data-del-mem="${m.id}" title="지우기">×</button>
    </div>`).join('') || '<div class="muted hint">아직 기억이 없어요.</div>';
}

async function notesPost(url, body) {
  const data = await postJson(url, body);
  if (data.error) { toast(data.error, true); return false; }
  render(data);
  return true;
}
$('todo-form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('todo-text').value.trim();
  if (!text) return;
  if (await notesPost(`/api/rooms/${ROOM}/todos`, { text, assignee: $('todo-assignee').value || null })) $('todo-text').value = '';
});
$('mem-form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('mem-text').value.trim();
  if (!text) return;
  if (await notesPost(`/api/rooms/${ROOM}/memories`, { text })) $('mem-text').value = '';
});
$('sch-form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('sch-text').value.trim();
  const at = $('sch-at').value;
  if (!text || !at) return toast('보낼 말과 시간을 적어 주세요', true);
  if (await notesPost(`/api/rooms/${ROOM}/schedules`, { text, at, repeat: $('sch-repeat').value })) {
    $('sch-text').value = '';
    toast('예약했어요');
  }
});
$('notes-side').addEventListener('click', async e => {
  const t = e.target;
  if (t.dataset.todo) return notesPost(`/api/rooms/${ROOM}/todos/${t.dataset.todo}/update`, { done: t.checked });
  if (t.dataset.delTodo) return notesPost(`/api/rooms/${ROOM}/todos/${t.dataset.delTodo}/delete`);
  if (t.dataset.delSch) return notesPost(`/api/rooms/${ROOM}/schedules/${t.dataset.delSch}/delete`);
  if (t.dataset.delMem) return notesPost(`/api/rooms/${ROOM}/memories/${t.dataset.delMem}/delete`);
});
// 예약 시간 기본값: 지금부터 1시간 뒤 정각
(() => {
  const d = new Date(Date.now() + 3600e3);
  d.setMinutes(0, 0, 0);
  const pad = n => String(n).padStart(2, '0');
  $('sch-at').value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
})();
