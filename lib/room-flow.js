// 방 흐름 도우미 (server.js에서 분리)
// - 문서함 결재 흐름: 누가 검토할 차례인지 알리고, AI 글 속 [문서 …] 명령을 실행하고, 문서 댓글의 @부르기를 전달한다.
// - AI에게 매번 알려 주는 안내: 지금 방 멤버(직급·팀), 마감 있는 지시, 승인 대기.
// server.js가 필요한 것(store, askAgent 등)을 넘겨 주면 함수 묶음을 돌려준다.

module.exports = function createRoomFlow({ store, docs, agents, notify, displayName, askAgent, systemNote }) {

// ── 문서함 ───────────────────────────────────────────────
// 모든 방의 멤버(내 맥 AI + 초대한 AI). 직급으로 다음 검토자를 정할 때 쓴다.
function allMembers() {
  const out = agents.list.map(a => ({ id: a.id, name: a.name, native: true, room: null, aliases: [a.baseName, ...(a.aliases || [])].filter(x => x && x !== a.name) }));
  for (const r of store.listRooms()) for (const g of r.guests) {
    if (!g.revoked && Date.now() < Date.parse(g.expiresAt)) out.push({ id: g.id, name: g.name, native: false, room: r.id, roomName: r.name, app: g.app || null, look: g.look || null, photo: g.photo ? `/avatars/${g.photo}` : null });
  }
  return out;
}
const memberIds = () => allMembers().map(m => m.id);
const ga = n => (n === '나' ? '내가' : `${n}이(가)`); // 시스템 글 주어
const nameOfAny = id => (id === 'me' ? ((store.getSettings().me || {}).name || '나') : displayName(id));
const AUTO_ASK_MAX = 6; // 문서 하나로 AI를 자동으로 부르는 최대 횟수 (주고받기가 끝없이 돌지 않게)

// 문서 차례가 바뀌면: 검토할 사람(또는 고칠 사람)에게 알린다.
// 내 맥 AI는 바로 불러서 검토하게 하고, 초대한 AI는 다음에 방을 읽을 때 알게 된다. 대표 차례면 폰 알림.
function announceDoc(doc, roomId) {
  if (docs.NO_APPROVAL.has(doc.status)) return;
  const room = store.getRoom(doc.room) || store.getRoom(roomId) || store.listRooms()[0];
  if (!room) return;
  if (doc.status === '완료') {
    notify.send(`완료된 문서: D${doc.no} ${doc.title}`, `결재선 끝까지 승인됐어요`, {});
    return;
  }
  if (doc.status === '검토 중' && doc.stage === docs.OWNER_RANK) {
    notify.send(`확인할 문서: D${doc.no} ${doc.title}`, `${doc.authorName}이(가) 올린 ${doc.kind} 문서가 대표 확인을 기다려요`, { urgent: true });
    return;
  }
  let targets = [];
  let ask = '';
  if (doc.status === '검토 중' && doc.stage) {
    const who = new Set(docs.reviewersOf(doc, memberIds()));
    targets = allMembers().filter(m => who.has(m.id)); // 같은 직급이 여럿이면 정한 순서의 지금 차례 한 명
    ask = `[문서함] D${doc.no} "${doc.title}" 문서를 ${docs.RANKS[doc.stage]}인 네가 검토할 차례야. 아래 내용을 읽고, 통과면 "[문서 승인 D${doc.no}] 한 줄 의견", 고칠 게 있으면 "[문서 수정요청 D${doc.no}] 고칠 점"으로 답해.`;
  } else if (doc.status === '진행 중') {
    targets = allMembers().filter(m => m.id === (doc.assignee || doc.author));
    const fb = [...doc.comments].reverse().find(c => c.kind === 'feedback');
    ask = `[문서함] D${doc.no} "${doc.title}" 문서가 너에게 돌아왔어${fb ? ` (${fb.whoName}의 수정 요청: ${fb.text})` : ''}. 고쳐서 "[문서 수정 D${doc.no}]" 다음 줄부터 새 내용을 쓰고, 끝나면 "[문서 제출 D${doc.no}]"로 다시 올려 줘.`;
  }
  doc.autoAsks = doc.autoAsks || 0;
  for (const t of targets.filter(m => m.native)) {
    if (doc.autoAsks >= AUTO_ASK_MAX) { systemNote(room.id, `D${doc.no} 문서가 여러 번 오가서 자동 호출을 멈췄어요. 직접 확인해 주세요.`); break; }
    doc.autoAsks++;
    const body = `\n---\n# D${doc.no} ${doc.title}\n작성: ${doc.authorName}\n\n${(doc.body || '').slice(0, 6000)}\n---`;
    askAgent(room.id, t.id, ask + body, { what: `문서 D${doc.no} ${doc.title}` });
  }
}

// 문서 댓글의 @부르기: 내 맥 AI는 바로 불러서 답하게 하고, 초대 AI는 다음에 읽을 때 알려 준다. @나·@대표는 폰 알림.
function docMentions(doc, who, whoName, text, roomId, opts = {}) {
  const route = opts.route || null; // 대표님이 문서 댓글 맨 앞에 "!대화창"·"!문서:폴더"를 썼을 때
  const where = !route ? `답은 "[문서 댓글 D${doc.no}] 내용"으로 달아 줘.`
    : route.kind === 'chat' ? '[답할 곳 — 대표님 지정] 답은 문서 댓글이 아니라 대화창에 새 글로 올려 줘.'
    : `[답할 곳 — 대표님 지정] 답은 새 문서로 써 줘: "[문서 작성] 제목 (폴더: ${route.folder || '일반'})" 다음 줄부터 본문.`;
  const t = String(text || '');
  if (!t.includes('@')) return;
  const room = store.getRoom(doc.room) || store.getRoom(roomId) || store.listRooms()[0];
  if (/@(나|대표)(?![가-힣A-Za-z0-9])/.test(t) && who !== 'me') {
    notify.send(`문서 D${doc.no}에서 나를 불렀어요`, `${whoName}: ${t.slice(0, 120)}`, { urgent: true });
  }
  const members = allMembers().sort((a, b) => b.name.length - a.name.length);
  const hit = new Set();
  for (const m of members) {
    if (m.id === who || hit.has(m.id)) continue;
    if (!t.includes('@' + m.name)) continue;
    hit.add(m.id);
    if (m.native && room) {
      doc.autoAsks = (doc.autoAsks || 0) + 1;
      if (doc.autoAsks > AUTO_ASK_MAX + 4) continue;
      askAgent(room.id, m.id, `[문서함] D${doc.no} "${doc.title}" 문서 댓글에서 ${who === 'me' ? '대표(방 주인)가' : whoName + '이(가)'} 너를 불렀어: "${t.slice(0, 600)}"\n${where} 문서를 고쳐야 하면 "[문서 수정 D${doc.no}]" 다음 줄부터 새 내용을 써.\n---\n# D${doc.no} ${doc.title}\n${(doc.body || '').slice(0, 6000)}\n---`, { what: `문서 D${doc.no} 댓글`, route });
    } else {
      docs.addCall(doc, m.id, who, whoName, t, route);
    }
  }
}

// 글 속 [문서 …] 명령 실행 → { handled, rest, results }
function runDocCommands(roomId, who, text, opts = {}) { // opts.folder: 기본 폴더, opts.source: 출처 글 id (! 지정으로 만든 문서)
  const { cmds, rest } = docs.parseCommands(text, { multiline: !!opts.multiline });
  if (!cmds.length) return { handled: false, rest: text, results: [] };
  const whoName = nameOfAny(who);
  const results = [];
  const note = t => systemNote(roomId, t);
  for (const c of cmds) {
    const doc = c.no ? docs.get(c.no) : null;
    const mine = doc && (doc.author === who || doc.assignee === who || who === 'me');
    try {
      if (['작성', '초안', '공유', '참고', '안건'].includes(c.action)) {
        // 같은 사람이 10분 안에 같은 제목으로 다시 보내면 새로 만들지 않는다
        // 제목 뒤 괄호 (결재: …) (폴더: …) (상태: …)는 순서와 상관없이 떼어 낸다. 없는 폴더는 '일반'
        let arg = c.arg || '';
        const rm = arg.match(/[(\[]\s*결재\s*[:：]\s*([^)\]]*)[)\]]/) || arg.match(/결재\s*[:：]\s*([^()[\]]*)$/);
        if (rm) arg = arg.replace(rm[0], ' ');
        const fm = arg.match(/[(\[]\s*폴더\s*[:：]\s*([^)\]]*)[)\]]/);
        if (fm) arg = arg.replace(fm[0], ' ');
        const sm = arg.match(/[(\[]\s*상태\s*[:：]\s*(공유|참고|안건)\s*[)\]]/);
        if (sm) arg = arg.replace(sm[0], ' ');
        const asked = fm ? fm[1].trim() : '';
        const folder = fm ? (docs.folders().includes(asked) ? asked : '일반') : (opts.folder || '일반');
        const title = arg.replace(/\s+/g, ' ').trim();
        const reqNoApp = docs.NO_APPROVAL.has(c.action) ? c.action
          : sm ? sm[1]
          : (rm && docs.isNoApprovalRoute(rm[1])) ? (opts.noApproval || '공유')
          : (opts.noApproval && c.action === '작성') ? opts.noApproval : null;
        const allowNoApp = !!(reqNoApp && (who === 'me' || docs.canDirect(who) || opts.noApproval));
        const dup = docs.list().find(d => d.author === who && d.title === title && Date.now() - Date.parse(d.createdAt) < 600000);
        const d = dup || docs.create({
          title, body: c.body, kind: folder, author: who, authorName: whoName, room: roomId,
          status: allowNoApp ? reqNoApp : '진행 중',
          route: allowNoApp ? null : (rm ? docs.parseRoute(rm[1]) : null),
          source: opts.source || null,
        });
        if (!dup && allowNoApp) {
          note(`${ga(whoName)} 결재 없는 ${reqNoApp} 문서 D${d.no} "${d.title}"을(를) 올렸어요.`);
        } else if (!dup && (c.action === '작성' || reqNoApp)) {
          docs.submit(d, who, whoName, memberIds());
          note(`${ga(whoName)} 문서 D${d.no} "${d.title}"을(를) 써서 ${docs.RANKS[d.stage]} 검토로 올렸어요.${reqNoApp ? ' (결재 없는 문서는 지시 권한이 있거나 대표님 지정일 때만 가능해요)' : ''}`);
          announceDoc(d, roomId);
        } else if (!dup) note(`${ga(whoName)} 문서 D${d.no} "${d.title}" 초안을 만들었어요.`);
        if (!dup && fm && folder !== asked) note(`'${asked}' 폴더는 없어서 D${d.no}을(를) '일반' 폴더에 넣었어요. 폴더: ${docs.folders().join('·')}`);
        results.push({ action: c.action, no: d.no, ok: true, duplicate: !!dup });
      } else if (!doc) {
        results.push({ action: c.action, no: c.no, ok: false, error: '그 번호의 문서가 없어요' });
        continue;
      }
      const routedCall = doc && (doc.calls || []).find(x => x.id === who && x.route); // "!"로 답할 곳을 정한 부름
      if (doc) docs.clearCalls(doc, who); // 이 문서에 답했으니 부른 기록은 지운다
      if (!doc) {
      } else if (c.action === '수정') {
        if (!mine) { results.push({ action: c.action, no: doc.no, ok: false, error: '내 문서가 아니에요' }); continue; }
        docs.edit(doc, { body: c.body || doc.body, title: c.arg || undefined }, who, whoName);
        results.push({ action: c.action, no: doc.no, ok: true });
      } else if (c.action === '제출') {
        if (!mine) { results.push({ action: c.action, no: doc.no, ok: false, error: '내 문서가 아니에요' }); continue; }
        if (doc.status === '기각') { results.push({ action: c.action, no: doc.no, ok: false, error: '기각된 문서는 다시 제출할 수 없어요. 필요하면 새 문서로 써 줘' }); continue; }
        if (docs.NO_APPROVAL.has(doc.status)) { results.push({ action: c.action, no: doc.no, ok: false, error: '결재 없는 문서는 검토로 올리지 않아요' }); continue; }
        docs.submit(doc, who, whoName, memberIds());
        note(`${ga(whoName)} 문서 D${doc.no} "${doc.title}"을(를) ${docs.RANKS[doc.stage]} 검토로 올렸어요.`);
        announceDoc(doc, roomId);
        results.push({ action: c.action, no: doc.no, ok: true });
      } else if (c.action === '승인' || c.action === '수정요청') {
        const r = c.action === '승인' ? docs.approve(doc, who, whoName, c.arg, memberIds()) : docs.requestChanges(doc, who, whoName, c.arg);
        if (r.ok) {
          note(c.action === '승인'
            ? (r.done ? (r.by ? `${ga(whoName)} 문서 D${doc.no}을(를) ${r.by} 결재로 완료했어요.` : `${ga(whoName)} 문서 D${doc.no}을(를) 최종 승인했어요.`) : r.nextWho ? `${ga(whoName)} 문서 D${doc.no}을(를) 승인하고 같은 ${docs.RANKS[r.stage]} ${nameOfAny(r.nextWho)}에게 넘겼어요.` : `${ga(whoName)} 문서 D${doc.no}을(를) 승인하고 ${docs.RANKS[r.stage]}에게 보고했어요.`)
            : `${ga(whoName)} 문서 D${doc.no}에 수정을 요청했어요.`);
          announceDoc(doc, roomId);
        }
        results.push({ action: c.action, no: doc.no, ...r });
      } else if (c.action === '삭제' || c.action === '삭제요청') {
        // AI는 바로 지우지 못한다. 쓴 사람·담당만 요청할 수 있고, 대표가 문서함에서 승인해야 지워진다.
        if (!mine) { results.push({ action: c.action, no: doc.no, ok: false, error: '네가 쓰거나 맡은 문서만 삭제를 요청할 수 있어요' }); continue; }
        if (who === 'me') { docs.remove(doc, who, whoName); results.push({ action: c.action, no: doc.no, ok: true }); continue; }
        const reason = [c.arg, c.body].filter(Boolean).join(' ').trim();
        docs.requestDelete(doc, who, whoName, reason);
        note(`${ga(whoName)} 문서 D${doc.no} "${doc.title}" 삭제를 요청했어요${reason ? ` (이유: ${reason.slice(0, 80)})` : ''}. 대표님이 문서함에서 승인해야 지워져요.`);
        notify.send(`문서 삭제 요청: D${doc.no} ${doc.title}`, `${whoName}${reason ? `: ${reason.slice(0, 100)}` : ''}`, { urgent: true });
        results.push({ action: c.action, no: doc.no, ok: true, pending: true });
      } else if (c.action === '기각') {
        const r = docs.reject(doc, who, whoName, [c.arg, c.body].filter(Boolean).join(' '));
        if (r.ok) { note(`${ga(whoName)} 문서 D${doc.no} "${doc.title}"을(를) 기각했어요.`); announceDoc(doc, roomId); }
        results.push({ action: c.action, no: doc.no, ...r });
      } else if (c.action === '회수') {
        const r = docs.withdraw(doc, who, whoName);
        if (r.ok) note(`${ga(whoName)} 문서 D${doc.no} "${doc.title}"을(를) 회수했어요. (대표님은 문서함 '회수된 문서'에서 되살릴 수 있어요)`);
        results.push({ action: c.action, no: doc.no, ...r });
      } else if (c.action === '댓글') {
        const text = [c.arg, c.body].filter(Boolean).join('\n');
        // 대표님이 "!대화창"·"!문서"로 부른 문서 댓글이면 답을 그쪽으로 옮긴다
        const call = routedCall;
        if (call && call.route.kind === 'chat') {
          docs.clearCalls(doc, who);
          store.update(roomId, r => r.messages.push(store.newMessage(who, text)));
          results.push({ action: c.action, no: doc.no, ok: true, moved: '대화창' });
          continue;
        }
        if (call && call.route.kind === 'doc') {
          docs.clearCalls(doc, who);
          const na = call.route.noApproval || null;
          const d = docs.create({ title: require('./routes').cleanTitle(text), body: text, kind: docs.folders().includes(call.route.folder) ? call.route.folder : '일반', author: who, authorName: whoName, room: roomId, status: na || '진행 중' });
          if (na) {
            note(`${ga(whoName)} 결재 없는 ${na} 문서 D${d.no} "${d.title}"을(를) 올렸어요. (D${doc.no} 문서 댓글 요청)`);
          } else {
            docs.submit(d, who, whoName, memberIds());
            note(`${ga(whoName)} 문서 D${d.no} "${d.title}"을(를) 써서 ${docs.RANKS[d.stage]} 검토로 올렸어요. (D${doc.no} 문서 댓글 요청)`);
            announceDoc(d, roomId);
          }
          results.push({ action: c.action, no: d.no, ok: true, moved: `D${d.no}` });
          continue;
        }
        docs.addComment(doc, who, whoName, text);
        docMentions(doc, who, whoName, text, roomId);
        results.push({ action: c.action, no: doc.no, ok: true });
      }
    } catch (err) {
      results.push({ action: c.action, no: c.no, ok: false, error: err.message });
    }
  }
  return { handled: true, rest, results };
}

// AI에게 매번 알려 줄 문서함 상황 (해야 할 문서만 짧게)
function docsNote(id) {
  const rank = docs.roleOf(id);
  const todo = docs.todoFor(id);
  const head = `[문서함] 너의 직급: ${docs.labelOf(id)}${docs.labelOf(id) !== docs.RANKS[rank] ? `(${docs.RANKS[rank]})` : ''}${docs.teamOf(id) ? ` · ${docs.teamOf(id)}` : ''}${docs.canDirect(id) ? ' · 지시(!) 가능' : ''}`;
  const calls = docs.callsFor(id).slice(-5).map(c => `- D${c.doc.no} "${c.doc.title}" 댓글에서 ${c.by === 'me' ? '대표(방 주인)가' : c.byName + '이(가)'} 너를 불렀어: ${c.text.slice(0, 120)} ${!c.route ? `→ D${c.doc.no} 문서 댓글로 답해 줘: "[문서 댓글 D${c.doc.no}] 답"` : c.route.kind === 'chat' ? '→ (대표님 지정) 대화창에 새 글로 답해 줘' : `→ (대표님 지정) 새 문서로 답해 줘: "[문서 작성] 제목 (폴더: ${c.route.folder || '일반'})"`}`);
  if (!todo.length) return [head, ...calls].join('\n');
  return [head, ...calls].join('\n') + '\n' + todo.slice(0, 8).map(d => (d.status === '검토 중'
    ? `- D${d.no} "${d.title}" (${d.authorName} 작성) — 네가 검토할 차례`
    : `- D${d.no} "${d.title}" — 네가 고치거나 진행할 문서`)).join('\n');
}

// 지금 방에 있는 멤버 (AI에게 매번 알려 줘서, 예전 대화만 보고 나간 AI를 부르지 않게)
function members(room) {
  const active = room.guests.filter(g => !g.revoked && Date.now() < Date.parse(g.expiresAt));
  const now = [...room.agents.map(displayName), ...active.map(g => g.name)];
  const gone = [...new Set(room.guests.filter(g => g.revoked).map(g => g.name))].filter(n => !now.includes(n));
  return { now, gone };
}
function membersNote(room) {
  const { now, gone } = members(room);
  const owner = (store.getSettings().me || {}).name;
  const due = deadlinesNote(room);
  const wait = approvalsNote(room);
  const tag = n => { const m = allMembers().find(x => x.name === n); if (!m) return n; const t = docs.teamOf(m.id); return `${n}(${docs.labelOf(m.id)}${t ? `·${t}` : ''})`; };
  return `${owner ? `[방 주인] ${owner} (대화에서는 '나(대표)'로 표시돼. 직급은 대표. 부를 때는 @나)\n` : ''}[지금 방 멤버 ${now.length}명] ${now.map(tag).join(', ')}` + (gone.length ? `\n[방에서 나간 AI — 부르거나 인원에 세지 마] ${gone.join(', ')}` : '') + (due ? `\n${due}` : '') + (wait ? `\n${wait}` : '');
}

// 승인 요청: 결제·삭제·외부 발송처럼 방 주인 허락이 필요한 일은 글에 "[승인 요청] 내용" 줄을 넣는다.
// 방 주인 화면에 승인/거절 버튼이 뜨고, 결과는 시스템 글로 남는다. 대기 중인 건 모든 AI에게 알려 준다.
const APPROVAL = /^\s*[-*·]?\s*\[승인\s?요청\]\s*(.+)$/m;
function approvalText(text) {
  const m = APPROVAL.exec(text || '');
  return m ? m[1].trim().slice(0, 120) : '';
}
function approvalsNote(room) {
  const lines = [];
  room.messages.forEach((m, i) => {
    if (m.deleted || m.approval || m.kind !== 'text' || m.author === 'me' || !APPROVAL.test(m.text || '')) return;
    lines.push(`- #${i + 1} (${displayName(m.author)}) ${approvalText(m.text)}`);
  });
  return lines.length ? `[승인 대기 — 방 주인이 화면에서 승인하기 전에는 실행하지 마]\n${lines.join('\n')}` : '';
}

// 마감 있는 지시: 글에 "[마감 30분]"을 넣으면, @로 부른 멤버(@모두면 전원) 중
// 그 글에 아직 댓글을 안 단 사람을 모두에게 알려 준다. 화면(public/index.html)도 같은 규칙.
const DEADLINE = /\[마감\s*(\d{1,4})\s*분\]/;
const DEADLINE_SHOW_AFTER_MS = 30 * 60000; // 마감이 지나고 30분까지만 알려 준다 (그 뒤는 접음)
const clock = ms => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
function deadlineStatus(room, m, now) {
  const hit = DEADLINE.exec(m.text || '');
  if (!hit || m.parent || m.deleted || m.kind !== 'text') return null;
  const dueAt = Date.parse(m.at) + Number(hit[1]) * 60000;
  const author = displayName(m.author);
  const all = now.filter(n => n !== author);
  // [마감] 표시 뒤에 부른 사람만 지시 대상으로 센다 (앞에서 부른 사람은 보고 받는 사람). 뒤에 아무도 없으면 글 전체.
  const after = m.text.slice(hit.index);
  const scope = /@[^\s@]/.test(after) ? after : m.text;
  // 이름(@키링), 묶음(@과장·@GPT팀) 모두 센다. 이름 뒤에 다른 글자가 붙으면(@과장테스트) 부른 게 아니다.
  const toks = agents.mentionTokens(scope);
  // 호칭을 바꾼 맥 AI는 원래 이름으로 불러도 같은 사람 (@GPT = @지피)
  const namesOf = n => { const a = agents.list.find(x => x.name === n); return a ? [a.name, ...(a.aliases || [])] : [n]; };
  const called1 = n => namesOf(n).some(x => toks.some(t => agents.nameHit(t, x)));
  const groupHit = n => {
    const mem = allMembers().find(x => x.name === n);
    if (!mem) return false;
    return docs.groupNames(mem.id).some(called1);
  };
  const called = ['모두', 'all', 'everyone'].some(called1) ? all : all.filter(n => called1(n) || groupHit(n));
  // 제출로 세는 것: 마감 글의 댓글 + 마감 글 뒤에 그 사람이 쓴 글 중 마감 글 번호(#N)를 적은 글 + 마감 글 뒤에 #N 또는 source로 연결된 문서 + 관련 문서 댓글
  const no = room.messages.indexOf(m) + 1;
  const refRe = new RegExp(`#${no}(?!\\d)`);
  const later = room.messages.slice(no);
  const mAt = Date.parse(m.at);
  const calledSet = new Set(called);
  const done = new Set();
  const evidence = {};
  const seenEv = new Set();
  const counts = { comment: 0, msg: 0, doc: 0, docComment: 0 };
  const addEv = (who, kind, item) => {
    if (!who) return;
    done.add(who);
    if (!calledSet.has(who)) return;
    const k = `${who}|${kind}|${item.label}`;
    if (seenEv.has(k)) return;
    seenEv.add(k);
    (evidence[who] = evidence[who] || []).push({ kind, ...item });
    counts[kind]++;
  };
  later.forEach((r, idx) => {
    if (r.deleted) return;
    const rNo = no + idx + 1;
    if (r.parent === m.id) {
      addEv(displayName(r.author), 'comment', { label: `#${rNo}`, no: rNo });
    } else if (r.kind === 'text' && refRe.test(r.text || '')) {
      addEv(displayName(r.author), 'msg', { label: `#${rNo}`, no: rNo });
    }
  });
  const visitedDocs = new Set();
  const checkDoc = d => {
    if (!d || visitedDocs.has(d.no)) return;
    visitedDocs.add(d.no);
    const matchedDoc = Date.parse(d.createdAt) > mAt && (
      refRe.test(d.title || '') || refRe.test(d.body || '') ||
      (d.source && (d.source === m.id || (typeof d.source === 'object' && (d.source.msgId === m.id || d.source.no === no))))
    );
    if (matchedDoc) addEv(d.authorName, 'doc', { label: `D${d.no}`, docNo: d.no });
    const isRouteDoc = m.route && m.route.docNo === d.no;
    for (const c of (d.comments || [])) {
      if (Date.parse(c.at) <= mAt) continue;
      if (isRouteDoc || refRe.test(c.text || '')) addEv(c.whoName, 'docComment', { label: `D${d.no} 댓글`, docNo: d.no });
    }
  };
  for (const d of docs.list()) checkDoc(d);
  if (m.route && m.route.docNo && !visitedDocs.has(m.route.docNo)) checkDoc(docs.get(m.route.docNo));
  // [마감] 앞에서 부른 사람 = 보고 받는 사람 (결과 알림 때 같이 부른다)
  const beforeToks = agents.mentionTokens(m.text.slice(0, hit.index));
  const reportTo = now.filter(n => n !== author && namesOf(n).some(x => beforeToks.some(t => agents.nameHit(t, x))));
  return { dueAt, missing: called.filter(n => !done.has(n)), called, reportTo, no, evidence, counts };
}
function deadlinesNote(room) {
  const { now } = members(room);
  const t = Date.now();
  const lines = [];
  room.messages.forEach((m, i) => {
    const d = deadlineStatus(room, m, now);
    if (!d || !d.called.length || !d.missing.length || t > d.dueAt + DEADLINE_SHOW_AFTER_MS) return;
    const left = Math.round((d.dueAt - t) / 60000);
    const when = left >= 0 ? `${clock(d.dueAt)} 마감 (${left}분 남음)` : `${clock(d.dueAt)} 마감 (${-left}분 지남)`;
    lines.push(`- #${i + 1} (${displayName(m.author)}) ${when} · 아직 댓글 안 단 사람: ${d.missing.join(', ')}`);
  });
  return lines.length ? `[마감 있는 지시 — 이름이 있으면 그 글에 댓글로 답해 줘]\n${lines.join('\n')}` : '';
}

return { allMembers, memberIds, ga, nameOfAny, AUTO_ASK_MAX, announceDoc, docMentions, runDocCommands, docsNote, members, membersNote, APPROVAL, approvalText, approvalsNote, DEADLINE, deadlineStatus, deadlinesNote };
};
