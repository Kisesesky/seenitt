// 방 안의 글: 보내기·사진·승인·고정·공지·문서로 옮기기·호출 확인·저장·반응·지우기
// (server.js에서 분리) server.js가 필요한 것을 넘겨 주면, 방 주소(/api/rooms/:id/…)를 처리하는 함수를 돌려준다.

module.exports = function create(ctx) {
  const { APPROVAL, REACTIONS, UPLOAD_DIR, approvalText, crypto, displayName, docs, fs, memberNote, nameOfAny, path, postAsMe, readBody, roomDeltaView, roomStateRev, roomView, status, store, systemNote } = ctx;
  const send = (...args) => { ctx.sendJson(...args); return true; };
  // 처리했으면 true, 이 파일 주소가 아니면 false
  return async function handle(req, res, url, parts, room) {
    // GET /api/rooms/:id (?after=N&since=rev 증분 조회 지원)
    if (req.method === 'GET' && !parts[3]) {
      const afterRaw = url.searchParams.get('after');
      const since = url.searchParams.get('since') || '';
      const curRev = roomStateRev(room);
      if (afterRaw !== null && afterRaw !== '') {
        const after = Number(afterRaw);
        if (Number.isInteger(after) && after >= 0 && after <= room.messages.length) {
          if (since && since === curRev && after === room.messages.length) return send(res, 200, { same: true, rev: curRev });
          const sinceStore = Number(since.split('.')[0]) || 0;
          return send(res, 200, roomDeltaView(room, req, after, sinceStore));
        }
      }
      return send(res, 200, roomView(room, req));
    }

    // POST /api/rooms/:id/messages { text }
    if (req.method === 'POST' && parts[3] === 'messages' && !parts[4]) {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      const attachments = (Array.isArray(body.attachments) ? body.attachments : [])
        .map(f => path.basename(String(f))).filter(f => fs.existsSync(path.join(UPLOAD_DIR, f))).slice(0, 8);
      if (!text && !attachments.length) return send(res, 400, { error: '내용이 비어 있어요' });
      postAsMe(room.id, text, body.parent, attachments);
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/upload { data: 'data:image/...;base64,...' } — 사진 올리기 → { file }
    if (req.method === 'POST' && parts[3] === 'upload') {
      const body = await readBody(req);
      const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return send(res, 400, { error: '사진(png·jpg·webp·gif)만 올릴 수 있어요' });
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 8 * 1024 * 1024) return send(res, 400, { error: '사진이 너무 커요 (8MB까지)' });
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      const file = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
      return send(res, 200, { file });
    }

    // POST /api/rooms/:id/approvals { id, decision: 'approve' | 'reject' } — AI의 [승인 요청]에 방 주인이 답한다.
    // 이 주소는 방 주인 화면(로그인한 웹)에서만 부를 수 있다. 초대한 AI가 방 글로 "승인했다"고 써도 승인이 아니다.
    if (req.method === 'POST' && parts[3] === 'approvals') {
      const body = await readBody(req);
      const decision = body.decision === 'approve' ? 'approved' : body.decision === 'reject' ? 'rejected' : null;
      if (!decision) return send(res, 400, { error: '승인 또는 거절을 골라 주세요' });
      let no = 0, who = '', what = '';
      store.update(room.id, r => {
        const i = r.messages.findIndex(m => m.id === body.id && !m.deleted && APPROVAL.test(m.text || ''));
        if (i < 0 || r.messages[i].approval) return;
        r.messages[i].approval = { status: decision, at: new Date().toISOString() };
        store.touchMsg(r.messages[i]);
        no = i + 1; who = displayName(r.messages[i].author); what = approvalText(r.messages[i].text);
      });
      if (!no) return send(res, 400, { error: '이미 처리했거나 승인 요청이 아닌 글이에요' });
      systemNote(room.id, `방 주인이 #${no} ${who}의 승인 요청을 ${decision === 'approved' ? '승인' : '거절'}했어요: ${what}`);
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/pins { id } — 고정 메시지 넣기/빼기 (여러 개)
    if (req.method === 'POST' && parts[3] === 'pins') {
      const body = await readBody(req);
      store.update(room.id, r => {
        const pins = (r.pins = r.pins || []);
        const i = pins.indexOf(body.id);
        if (i >= 0) pins.splice(i, 1);
        else if (r.messages.some(m => m.id === body.id && !m.deleted)) pins.push(body.id);
      });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/messages/:msgId/todoc { title, kind } — 대화 글을 문서함 문서로 옮기기
    if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && parts[5] === 'todoc') {
      const m = room.messages.find(x => x.id === parts[4] && !x.deleted && x.kind === 'text');
      if (!m) return send(res, 404, { error: '글을 찾지 못했어요' });
      if (m.docNo && docs.get(m.docNo)) return send(res, 400, { error: `이미 문서 D${m.docNo}로 옮겼어요` });
      const body = await readBody(req);
      const who = m.author;
      const no = room.messages.indexOf(m) + 1;
      const d = docs.create({ title: body.title, body: m.text, kind: body.kind, author: who, authorName: nameOfAny(who), room: room.id,
        status: who === 'me' ? '시작 전' : '진행 중', source: { room: room.id, msgId: m.id, no } }); // source: 문서 → 원글 링크
      docs.addComment(d, 'me', nameOfAny('me'), `대화창 #${no} 글에서 옮겨 왔어요.`, 'comment', true);
      store.update(room.id, r => { const x = r.messages.find(y => y.id === m.id); if (x) { x.docNo = d.no; store.touchMsg(x); } });
      memberNote(room.id, `#${no} ${displayName(who)}의 글을 문서 D${d.no} "${d.title}"(으)로 옮겼어요. 초대 AI는 문서 주소 /docs/${d.no} 로 읽을 수 있어요.`);
      return send(res, 200, { no: d.no, room: roomView(store.getRoom(room.id), req) });
    }

    // POST /api/rooms/:id/calls-seen { ids } — '나를 부른 글'을 확인한 것으로 표시 (기기가 달라도 같이 사라지게 서버에 둔다)
    if (req.method === 'POST' && parts[3] === 'calls-seen') {
      const body = await readBody(req);
      const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).map(String);
      store.update(room.id, r => {
        const set = new Set(r.callsSeen || []);
        ids.forEach(id => set.add(id));
        r.callsSeen = [...set].slice(-1000);
      });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/pin { id } — 공지로 올리기 (id 없으면 공지 내리기)
    if (req.method === 'POST' && parts[3] === 'pin') {
      const body = await readBody(req);
      store.update(room.id, r => { r.pinned = r.messages.some(m => m.id === body.id && !m.deleted) ? body.id : null; });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/messages/:msgId/save — 글 저장(즐겨찾기) 켜기/끄기
    if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && parts[5] === 'save') {
      store.update(room.id, r => {
        const m = r.messages.find(x => x.id === parts[4]);
        if (m) { m.saved = !m.saved; store.touchMsg(m); }
      });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/messages/:msgId/react { emoji } — 내 반응 달기/떼기
    // POST /api/rooms/:id/messages/:msgId/delete — 메시지 지우기 (번호는 그대로 두고 내용만 지움)
    // ── 완전히 지우기 ──
    // 글 번호(#)가 밀리지 않도록 자리는 남기고 내용을 모두 지운다(kind: 'gone'). 화면·AI 어디에도 안 보인다.
    // POST /api/rooms/:id/messages/:msgId/wipe — 글 하나 (원글이면 그 댓글까지)
    // POST /api/rooms/:id/wipe-author { author } — 한 AI(또는 나)가 이 방에 쓴 글 전부 + 그 AI의 대화 기억
    // POST /api/rooms/:id/wipe-all { confirm: 방 이름 } — 방의 대화 전부 + 내 맥 AI들의 대화 기억
    const wipeAct = parts[3] === 'messages' && parts[5] === 'wipe' ? 'one' : parts[3] === 'wipe-author' ? 'author' : parts[3] === 'wipe-all' ? 'all' : null;
    if (req.method === 'POST' && wipeAct) {
      const body = wipeAct === 'one' ? {} : await readBody(req);
      if (wipeAct === 'all' && body.confirm !== room.name) return send(res, 400, { error: '방 이름이 맞지 않아요' });
      let count = 0;
      const files = [];
      store.update(room.id, r => {
        const targets = new Set();
        if (wipeAct === 'one') {
          const m = r.messages.find(x => x.id === parts[4]);
          if (m) { targets.add(m.id); r.messages.forEach(x => { if (x.parent === m.id) targets.add(x.id); }); }
        } else if (wipeAct === 'author') {
          r.messages.forEach(x => { if (x.author === body.author) targets.add(x.id); });
        } else {
          r.messages.forEach(x => targets.add(x.id));
        }
        for (const m of r.messages) {
          if (!targets.has(m.id) || m.kind === 'gone') continue;
          files.push(...(m.attachments || []));
          for (const k of Object.keys(m)) if (!['id', 'at', 'parent'].includes(k)) delete m[k];
          m.kind = 'gone'; m.author = 'gone'; m.text = '';
          store.touchMsg(m);
          count++;
        }
        if (r.pinned && targets.has(r.pinned)) r.pinned = null;
        if (r.pins) r.pins = r.pins.filter(id => !targets.has(id));
        // AI가 기억하는 대화도 지운다 (다음에 부르면 새 대화로 시작)
        if (wipeAct === 'author' && r.sessions) delete r.sessions[body.author];
        if (wipeAct === 'all') r.sessions = {};
      });
      for (const f of files) { try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(f))); } catch (_) {} }
      if (wipeAct !== 'one' && count) systemNote(room.id, wipeAct === 'all' ? '대화를 모두 지웠어요.' : `${displayName(body.author)}의 글 ${count}개를 지웠어요.`);
      return send(res, 200, { ...roomView(store.getRoom(room.id), req), wiped: count });
    }

    // POST /api/rooms/:id/messages/:msgId/edit { text } — 내 글 고치기 ('수정됨' 표시)
    if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && parts[5] === 'edit') {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return send(res, 400, { error: '내용이 비어 있어요' });
      let ok = false;
      store.update(room.id, r => {
        const m = r.messages.find(x => x.id === parts[4]);
        if (!m || m.deleted || m.kind !== 'text' || m.author !== 'me') return;
        if (m.text !== text) { m.text = text; m.editedAt = new Date().toISOString(); store.touchMsg(m); }
        ok = true;
      });
      if (!ok) return send(res, 400, { error: '내가 쓴 글만 고칠 수 있어요' });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/messages/:msgId/vote { option } — 투표 글에 내 표 (한 사람 한 표, 같은 걸 다시 누르면 취소)
    if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && parts[5] === 'vote') {
      const body = await readBody(req);
      const option = String(body.option || '').trim();
      let err = null;
      store.update(room.id, r => {
        const m = r.messages.find(x => x.id === parts[4]);
        if (!m || m.deleted || !/^\[투표\]/.test(m.text || '')) { err = '투표 글이 아니에요'; return; }
        const opts = m.text.split('\n').slice(1).map(l => (l.match(/^\s*[-*]\s+(.+)$/) || [])[1]).filter(Boolean).map(x => x.trim());
        if (!opts.includes(option)) { err = '없는 항목이에요'; return; }
        const had = ((m.votes || {})[option] || []).includes('me');
        const votes = {};
        for (const [k, who] of Object.entries(m.votes || {})) { const left = who.filter(x => x !== 'me'); if (left.length) votes[k] = left; }
        if (!had) votes[option] = [...(votes[option] || []), 'me'];
        m.votes = votes;
        store.touchMsg(m);
      });
      if (err) return send(res, 400, { error: err });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }
    if (req.method === 'POST' && parts[3] === 'messages' && parts[4] && (parts[5] === 'react' || parts[5] === 'delete')) {
      const body = parts[5] === 'react' ? await readBody(req) : {};
      const emoji = String(body.emoji || '');
      if (parts[5] === 'react' && !REACTIONS.includes(emoji)) return send(res, 400, { error: '쓸 수 없는 이모지예요' });
      let found = false;
      let dropped = [];
      store.update(room.id, r => {
        const m = r.messages.find(x => x.id === parts[4]);
        if (!m || m.deleted) return;
        found = true;
        if (parts[5] === 'react') {
          m.reactions = m.reactions || {};
          const who = m.reactions[emoji] || [];
          m.reactions[emoji] = who.includes('me') ? who.filter(x => x !== 'me') : [...who, 'me'];
          if (!m.reactions[emoji].length) delete m.reactions[emoji];
        } else {
          m.deleted = true;
          m.text = '';
          delete m.reactions;
          dropped = m.attachments || [];
          delete m.attachments;
          if (r.pinned === m.id) r.pinned = null;
          if (r.pins) r.pins = r.pins.filter(x => x !== m.id);
        }
        store.touchMsg(m);
      });
      if (!found) return send(res, 404, { error: '메시지를 찾을 수 없어요' });
      // 지운 글의 사진 파일도 지운다 (다른 글이 같은 파일을 쓰면 남긴다)
      if (dropped.length) {
        const inUse = new Set(store.listRooms().flatMap(r => r.messages.flatMap(x => x.attachments || [])));
        for (const f of dropped) if (!inUse.has(f)) { try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(f))); } catch (_) {} }
      }
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // ── 친구 프로필 (맥에서만) ──

    return false;
  };
};
