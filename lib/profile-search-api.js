// 전역 대화 검색(GET /api/search) 및 프로필·AI 호칭 설정 API (/api/agent-name, /api/me, /api/me/photo)
const fs = require('fs');
const path = require('path');
const { readBody, sendJson } = require('./http-util');

module.exports = function createProfileSearchApi({
  store, docs, agents, access, AVATAR_DIR, SHAPES, COLORS,
  displayName, systemNote, roomView,
}) {
  return async function handleProfileSearchApi(req, res, url) {
    // GET /api/search?q=... — 전체 방 메시지 전문 검색 (최신순 최대 15건)
    if (req.method === 'GET' && url.pathname === '/api/search') {
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      if (q.length < 2) return sendJson(res, 200, { hits: [] });
      const hits = [];
      for (const r of store.listRooms()) {
        for (let i = r.messages.length - 1; i >= 0; i--) {
          const m = r.messages[i];
          if (m.deleted || m.kind === 'system' || m.kind === 'gone' || !m.text) continue;
          const idx = m.text.toLowerCase().indexOf(q);
          if (idx < 0) continue;
          const start = Math.max(0, idx - 24);
          const snippet = (start > 0 ? '…' : '') + m.text.slice(start, start + 90).replace(/\s+/g, ' ').trim();
          hits.push({
            room: r.id,
            roomName: r.name,
            id: m.id,
            parent: m.parent || null,
            who: displayName(m.author),
            text: snippet,
            at: m.at,
          });
        }
      }
      hits.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0));
      return sendJson(res, 200, { hits: hits.slice(0, 15) });
    }

    // POST /api/agent-name { id, name } — 내 맥 AI의 부르는 이름(호칭) (맥에서만)
    if (req.method === 'POST' && url.pathname === '/api/agent-name') {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const a = agents.list.find(x => x.id === body.id);
      if (!a) return sendJson(res, 400, { error: '내 맥 AI만 호칭을 바꿀 수 있어요' });
      const name = String(body.name || '').trim();
      if (name) {
        if (name.length > 12 || /[\s@#\[\]]/.test(name)) return sendJson(res, 400, { error: '호칭은 띄어쓰기·@·#·괄호 없이 12자까지예요' });
        const low = name.toLowerCase();
        const reserved = ['나', '모두', '대표', 'all', 'everyone', ...docs.rankNames(), ...require('./teams').load(docs.teams())];
        if (reserved.some(n => String(n).toLowerCase() === low)) return sendJson(res, 400, { error: `"${name}"은(는) 직급·팀·나·모두와 겹쳐서 쓸 수 없어요` });
        const others = [
          ...agents.list.filter(x => x.id !== a.id).flatMap(x => [x.name, x.baseName, ...(x.aliases || [])]),
          ...store.listRooms().flatMap(r => r.guests.filter(g => !g.revoked).map(g => g.name)),
        ];
        if (others.some(n => String(n).toLowerCase() === low)) return sendJson(res, 400, { error: `"${name}"은(는) 다른 멤버 이름과 겹쳐요` });
      }
      const map = { ...(store.getSettings().agentNames || {}) };
      if (name && name !== a.baseName) map[a.id] = name; else delete map[a.id];
      store.setSettings({ agentNames: map });
      agents.setNicknames(map);
      const roomId = url.searchParams.get('room');
      const room = roomId && store.getRoom(roomId);
      if (room) systemNote(room.id, name && name !== a.baseName ? `${a.baseName}의 호칭을 "${name}"(으)로 정했어요. @${name}, @${a.baseName} 둘 다 불러져요.` : `${a.baseName}의 호칭을 원래대로 돌렸어요.`);
      return sendJson(res, 200, room ? roomView(store.getRoom(room.id), req) : { ok: true });
    }

    // POST /api/me { name?, look? } · POST /api/me/photo { data } — 내 이름·아바타 (맥에서만)
    if (req.method === 'POST' && (url.pathname === '/api/me' || url.pathname === '/api/me/photo')) {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
      const body = await readBody(req);
      const me = { ...(store.getSettings().me || {}) };
      const oldPhoto = me.photo;
      if (url.pathname === '/api/me/photo') {
        const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
        if (body.data && !m) return sendJson(res, 400, { error: 'png·jpg·webp 사진만 쓸 수 있어요' });
        if (m) {
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 600 * 1024) return sendJson(res, 400, { error: '사진이 너무 커요' });
          fs.mkdirSync(AVATAR_DIR, { recursive: true });
          me.photo = `me-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
          fs.writeFileSync(path.join(AVATAR_DIR, me.photo), buf);
        } else me.photo = null;
        if (oldPhoto && oldPhoto !== me.photo) { try { fs.unlinkSync(path.join(AVATAR_DIR, path.basename(oldPhoto))); } catch (_) {} }
      } else {
        if (typeof body.name === 'string') {
          const name = body.name.trim().slice(0, 20);
          if (['모두', 'all', 'everyone'].includes(name)) return sendJson(res, 400, { error: '쓸 수 없는 이름이에요' });
          me.name = name || null;
        }
        if (body.look === null) me.look = null;
        else if (body.look && SHAPES.includes(body.look.shape) && COLORS.includes(body.look.color)) me.look = { shape: body.look.shape, color: body.look.color };
      }
      store.setSettings({ me });
      return sendJson(res, 200, { me });
    }

    return false;
  };
};
