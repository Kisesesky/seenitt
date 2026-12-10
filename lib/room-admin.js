// 방 관리: 친구 프로필·사진, 방 설정, 초대·내보내기·답 붙여넣기·새 링크, 방 이름·지우기, 작업 멈추기·다시 하기, 토론 정지
// (server.js에서 분리) server.js가 필요한 것을 넘겨 주면, 방 주소(/api/rooms/:id/…)를 처리하는 함수를 돌려준다.

module.exports = function create(ctx) {
  const { APP_KEYS, AVATAR_DIR, EXT_PORT, INTERVALS, INVITE_DAYS, access, askAgent, cleanLook, cli, crypto, debates, displayName, fs, memberNote, members, notes, onGuestMessage, path, readBody, roomView, roomsSummary, store, systemNote, tasks, tunnel } = ctx;
  const send = (...args) => { ctx.sendJson(...args); return true; };
  // 처리했으면 true, 이 파일 주소가 아니면 false
  return async function handle(req, res, url, parts, room) {
    // POST /api/rooms/:id/members/:mid/profile { name?, interval? }
    // POST /api/rooms/:id/members/:mid/photo { data: 'data:image/png;base64,...' } (빈 값이면 사진 지우기)
    if (req.method === 'POST' && parts[3] === 'members' && parts[4]) {
      if (!access.isLocal(req)) return send(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const mid = parts[4];
      const isAgent = room.agents.includes(mid);
      const guest = room.guests.find(g => g.id === mid && !g.revoked);
      if (!isAgent && !guest) return send(res, 404, { error: '친구를 찾을 수 없어요' });
      const body = await readBody(req);

      if (parts[5] === 'photo') {
        const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
        let file = null;
        if (m) {
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 600 * 1024) return send(res, 400, { error: '사진이 너무 커요' });
          fs.mkdirSync(AVATAR_DIR, { recursive: true });
          file = `${mid}-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
          fs.writeFileSync(path.join(AVATAR_DIR, file), buf);
        } else if (body.data) {
          return send(res, 400, { error: 'png·jpg·webp 사진만 쓸 수 있어요' });
        }
        let old = null;
        store.update(room.id, r => {
          if (isAgent) { r.photos = r.photos || {}; old = r.photos[mid] || null; r.photos[mid] = file; } else { const g = r.guests.find(x => x.id === mid); old = g.photo || null; g.photo = file; }
        });
        // 옛 사진 파일은 지운다 (다른 방이 같은 파일을 쓰지 않을 때만)
        if (old && old !== file) {
          const used = store.listRooms().some(r => Object.values(r.photos || {}).includes(old) || (r.guests || []).some(g => g.photo === old));
          if (!used) { try { fs.unlinkSync(path.join(AVATAR_DIR, path.basename(old))); } catch (_) {} }
        }
        return send(res, 200, roomView(store.getRoom(room.id), req));
      }

      if (parts[5] === 'profile') {
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : null;
        if (name !== null && !isAgent) {
          const taken = [...room.agents.map(displayName), ...room.guests.filter(g => !g.revoked && g.id !== mid).map(g => g.name), '나', '모두'];
          if (!name) return send(res, 400, { error: '이름을 적어 주세요' });
          if (taken.includes(name)) return send(res, 400, { error: '이미 쓰는 이름이에요' });
        }
        const interval = Number(body.interval);
        store.update(room.id, r => {
          const g = r.guests.find(x => x.id === mid);
          if (!g) return;
          g.notices = g.notices || [];
          if (name && name !== g.name) {
            g.notices.push(`이 방에서 네 이름이 "${g.name}"에서 "${name}"(으)로 바뀌었어. 앞으로 '@${name}'로 불리면 답해 줘.`);
            g.name = name;
          }
          if (INTERVALS.includes(interval) && interval !== (g.interval || 1)) {
            g.interval = interval;
            g.notices.push(`방 확인 주기를 ${interval}분마다로 바꿔 줘. 반복 예약 작업의 간격을 ${interval}분으로 고쳐 주면 돼.`);
          }
        });
        return send(res, 200, roomView(store.getRoom(room.id), req));
      }
    }

    // ── 방 노트: 할 일 · 예약 · 기억 ──
    if (req.method === 'POST' && ['todos', 'schedules', 'memories'].includes(parts[3])) {
      const body = await readBody(req);
      try {
        if (parts[3] === 'todos' && !parts[4]) notes.addTodo(room.id, String(body.text || '').trim() || '(빈 할 일)', 'me', body.assignee || null);
        if (parts[3] === 'todos' && parts[5] === 'update') notes.updateTodo(room.id, parts[4], body);
        if (parts[3] === 'todos' && parts[5] === 'delete') notes.removeTodo(room.id, parts[4]);
        if (parts[3] === 'memories' && !parts[4]) {
          const text = String(body.text || '').trim();
          if (!text) return send(res, 400, { error: '기억할 내용을 적어 주세요' });
          notes.addMemory(room.id, text, 'me');
        }
        if (parts[3] === 'memories' && parts[5] === 'delete') notes.removeMemory(room.id, parts[4]);
        if (parts[3] === 'schedules' && !parts[4]) notes.addSchedule(room.id, body);
        if (parts[3] === 'schedules' && parts[5] === 'delete') notes.removeSchedule(room.id, parts[4]);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/settings { mode, moderator, maxTurns }
    if (req.method === 'POST' && parts[3] === 'settings') {
      const body = await readBody(req);
      store.update(room.id, r => {
        if (['call', 'debate', 'lead'].includes(body.mode)) r.mode = body.mode;
        if (body.lead && r.agents.includes(body.lead)) r.lead = body.lead;
        if (body.moderator && r.agents.includes(body.moderator)) r.debate.moderator = body.moderator;
        const n = Number(body.maxTurns);
        if (Number.isInteger(n) && n >= 2 && n <= 30) r.debate.maxTurns = n;
      });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/invites { name } — 초대 만들기
    if (req.method === 'POST' && parts[3] === 'invites' && !parts[4]) {
      const body = await readBody(req);
      const name = String(body.name || '').trim().slice(0, 20);
      if (!name) return send(res, 400, { error: '이름을 적어 주세요' });
      const taken = [...room.agents.map(displayName), ...room.guests.filter(g => !g.revoked).map(g => g.name), '나', '모두'];
      if (taken.includes(name)) return send(res, 400, { error: '이미 쓰는 이름이에요' });
      store.update(room.id, r => {
        r.guests.push({
          id: 'guest-' + crypto.randomBytes(4).toString('hex'),
          name,
          look: cleanLook(body.look),
          app: APP_KEYS.includes(body.app) ? body.app : null,
          token: crypto.randomBytes(18).toString('base64url'),
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5).toISOString(),
        });
      });
      memberNote(room.id, `${name}님이 방에 들어왔어요.`);
      if (store.getSettings().publicOn) tunnel.start(EXT_PORT);
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/look { id, shape, color } — 친구 캐릭터 바꾸기 (맥에서만)
    if (req.method === 'POST' && parts[3] === 'look') {
      if (!access.isLocal(req)) return send(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const look = cleanLook(body);
      if (!look) return send(res, 400, { error: '모양이나 색이 올바르지 않아요' });
      store.update(room.id, r => {
        const g = r.guests.find(x => x.id === body.id);
        if (g && 'app' in body) { g.app = APP_KEYS.includes(body.app) ? body.app : null; g.appSet = true; } // 어떤 AI인지 (아이콘)
        if (g) g.look = look;
        else if (r.agents.includes(body.id)) (r.looks = r.looks || {})[body.id] = look;
      });
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/invites/:guestId/revoke — 초대 취소
    if (req.method === 'POST' && parts[3] === 'invites' && parts[5] === 'revoke') {
      let left = null;
      store.update(room.id, r => {
        const g = r.guests.find(x => x.id === parts[4]);
        if (g && !g.revoked) left = g.name;
        if (g) g.revoked = true;
      });
      if (left) memberNote(room.id, `${left}님이 방에서 나갔어요. 이제 @${left}로 불러도 전달되지 않아요.`);
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/delete — 방 지우기 (방이 하나뿐이면 못 지움)
    if (req.method === 'POST' && parts[3] === 'delete') {
      if (store.listRooms().length <= 1) return send(res, 400, { error: '방이 하나뿐이라 지울 수 없어요' });
      if (debates[room.id]) debates[room.id].stop = true;
      for (const t of tasks[room.id] || []) {
        if (t.state === 'waiting') t.state = 'stopped';
        if (t.state === 'running') cli.stop(t.id);
      }
      delete tasks[room.id];
      store.removeRoom(room.id); // 그 방의 초대 링크도 같이 사라진다
      return send(res, 200, { rooms: roomsSummary() });
    }

    // POST /api/rooms/:id/rename { name } — 방 이름 바꾸기 (초대한 AI에게도 다음 확인 때 알려 줌)
    if (req.method === 'POST' && parts[3] === 'rename') {
      const body = await readBody(req);
      const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!name) return send(res, 400, { error: '방 이름을 적어 주세요' });
      if (name !== room.name) {
        store.update(room.id, r => {
          r.name = name;
          for (const g of r.guests) if (!g.revoked) (g.notices = g.notices || []).push(`방 이름이 "${name}"(으)로 바뀌었어.`);
        });
        systemNote(room.id, `방 이름을 "${name}"(으)로 바꿨어요.`);
      }
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/tasks/:taskId/stop — 작업 그만하기
    if (req.method === 'POST' && parts[3] === 'tasks' && parts[4] && parts[5] === 'stop') {
      const t = (tasks[room.id] || []).find(x => x.id === parts[4]);
      if (t && t.state === 'waiting') { t.state = 'stopped'; t.endedAt = new Date().toISOString(); }
      else if (t && t.state === 'running') cli.stop(t.id);
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/tasks/:taskId/retry — 멈추거나 실패한 작업 다시 하기
    if (req.method === 'POST' && parts[3] === 'tasks' && parts[4] && parts[5] === 'retry') {
      const t = (tasks[room.id] || []).find(x => x.id === parts[4]);
      if (t && (t.state === 'failed' || t.state === 'stopped')) {
        t.retried = true;
        askAgent(room.id, t.agent, t.extra, { parent: t.parent, what: t.what, lead: t.lead });
      }
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/tasks/clear — 끝난 작업 지우기
    if (req.method === 'POST' && parts[3] === 'tasks' && parts[4] === 'clear') {
      tasks[room.id] = (tasks[room.id] || []).filter(t => t.state === 'waiting' || t.state === 'running');
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/invites/:guestId/paste { text, replyTo } — 직접 글을 못 쓰는 AI의 답을 방 주인이 대신 올린다.
    // 그 AI가 보낸 것과 똑같이 처리한다 (댓글·[문서 …] 명령·@나 알림 포함).
    if (req.method === 'POST' && parts[3] === 'invites' && parts[5] === 'paste') {
      const g = room.guests.find(x => x.id === parts[4] && !x.revoked);
      if (!g) return send(res, 404, { error: '그 친구를 찾지 못했어요' });
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return send(res, 400, { error: '붙여넣을 내용이 없어요' });
      const replyNo = Number(String(body.replyTo || '').replace(/[^\d]/g, '')) || null;
      const result = onGuestMessage(room.id, g.id, text, replyNo, null, { pasted: true });
      if (!result.ok) return send(res, 400, { error: result.error || '올리지 못했어요' });
      return send(res, 200, { ...result, room: roomView(store.getRoom(room.id), req) });
    }

    // POST /api/rooms/:id/invites/:guestId/relink — 새 링크 (예전 주소는 바로 막힘, 기한 다시 30일)
    if (req.method === 'POST' && parts[3] === 'invites' && parts[5] === 'relink') {
      if (!access.isLocal(req)) return send(res, 403, { error: '맥에서만 할 수 있어요' });
      store.update(room.id, r => {
        const g = r.guests.find(x => x.id === parts[4] && !x.revoked);
        if (!g) return;
        g.token = crypto.randomBytes(18).toString('base64url');
        g.expiresAt = new Date(Date.now() + INVITE_DAYS * 864e5).toISOString();
      });
      if (store.getSettings().publicOn) tunnel.start(EXT_PORT);
      return send(res, 200, roomView(store.getRoom(room.id), req));
    }

    // POST /api/rooms/:id/stop — 토론 정지 (지금 말하는 AI까지만)
    if (req.method === 'POST' && parts[3] === 'stop') {
      if (debates[room.id]) debates[room.id].stop = true;
      return send(res, 200, roomView(room, req));
    }

    return false;
  };
};
