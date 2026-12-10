// 문서함 API (server.js에서 분리) — 대표(나) 화면이 쓰는 주소들
// ── 문서함 (모든 방 공통) ──
// GET /api/docs — 목록과 멤버·직급 / GET /api/docs/:no — 문서 한 장
// POST /api/docs { title, body, kind, assignee, room, status } — 새 문서 (담당자에게 맡기면 바로 알림)
// POST /api/docs/:no/(edit|submit|approve|changes|comment|delete) — 대표(나)의 작업
// POST /api/roles { id, rank } — 직급 정하기 (1 사원 · 2 대리 · 3 과장 · 4 부장)

module.exports = function createDocsApi(ctx) {
  const { askAgent, docs, readBody, store, systemNote, nameOfAny, allMembers, announceDoc, docMentions, memberIds, ga } = ctx;
  const send = (...args) => { ctx.sendJson(...args); return true; };
  const teams = require('./teams');
  const routes = require('./routes');
  const agentsLib = require('../agents');
  // 문서함 주소면 처리하고 true, 아니면 false
  return async function handleDocsApi(req, res, url) {
    if (!(url.pathname === '/api/docs' || url.pathname.startsWith('/api/docs/') || url.pathname === '/api/roles' || url.pathname === '/api/org' || url.pathname === '/api/ranks')) return false;
    const dp = url.pathname.split('/').filter(Boolean); // api, docs, :no, action
    const meName = nameOfAny('me');
    const view = d => ({ ...d, seenBy: undefined, stageName: d.stage ? docs.RANKS[d.stage] : null,
      roomName: (store.getRoom(d.room) || {}).name || null,
      team: docs.docTeam(d),
      reviewers: docs.reviewersOf(d, allMembers().map(m => m.id)).map(id => (allMembers().find(m => m.id === id) || {}).name).filter(Boolean),
      stalled: d.status === '검토 중' && d.stage && d.stage !== docs.OWNER_RANK && Date.now() - Date.parse(d.updatedAt) > 30 * 60000 });
    // 조직: 팀 목록 관리 (추가·이름 바꾸기·지우기). 팀 목록은 data/teams.json
    const teamList = () => teams.load(docs.teams());
    // 조직 화면용 멤버: 직급 id·서열·팀 호칭·지시 권한(개인 설정이 있으면 표시)·같은 직급 안 순서
    const orgMembers = () => allMembers().map(m => ({ ...m, rank: docs.roleOf(m.id), lv: docs.lv(docs.roleOf(m.id)), label: docs.labelOf(m.id), team: docs.teamOf(m.id), direct: docs.canDirect(m.id), directOver: docs.load().directOver[m.id] ?? null })).sort((a, b) => docs.orderIndexOf(a.id) - docs.orderIndexOf(b.id));
    const memberNames = () => allMembers().flatMap(m => [m.name, ...((agentsLib.get(m.id) || {}).aliases || [])]);
    if (url.pathname === '/api/org' && req.method === 'POST') {
      const body = await readBody(req);
      const list = teamList();
      const opts = { reserved: docs.rankNames(), members: memberNames(), list };
      const name = String(body.name || '').trim();
      if (body.op === 'add') {
        const bad = teams.badName(name, opts);
        if (bad) return send(res, 400, { error: bad });
        teams.save([...list, name].sort());
      } else if (body.op === 'rename') {
        if (!list.includes(body.from)) return send(res, 400, { error: '없는 팀이에요' });
        const bad = teams.badName(name, { ...opts, except: body.from });
        if (bad) return send(res, 400, { error: bad });
        teams.save(list.map(t => (t === body.from ? name : t)).sort());
        docs.renameTeam(body.from, name);
      } else if (body.op === 'remove') {
        if (!list.includes(name)) return send(res, 400, { error: '없는 팀이에요' });
        teams.save(list.filter(t => t !== name));
        docs.renameTeam(name, null);
      } else return send(res, 400, { error: '없는 작업이에요' });
    }
    // 직급 목록 (대표만): 추가·이름 바꾸기·순서·지우기·지시 권한 기본값·팀 호칭
    if (req.method === 'POST' && url.pathname === '/api/ranks') {
      const body = await readBody(req);
      const bad = n => {
        const low = n.toLowerCase();
        if (['나', '모두', 'all', 'everyone'].includes(low)) return `"${n}"은(는) 나·모두와 겹쳐요`;
        if (memberNames().some(x => String(x).toLowerCase() === low)) return `"${n}"은(는) 멤버 이름과 겹쳐요`;
        if (teamList().some(x => x.toLowerCase() === low)) return `"${n}"은(는) 팀 이름과 겹쳐요`;
        return null;
      };
      if (body.op === 'label' && !teamList().includes(String(body.team || ''))) return send(res, 400, { error: '목록에 있는 팀만 호칭을 정할 수 있어요' });
      const err = docs.rankOp(body, bad);
      if (err) return send(res, 400, { error: err });
    }
    if (url.pathname === '/api/roles' || url.pathname === '/api/org' || url.pathname === '/api/ranks') {
      if (req.method === 'POST' && url.pathname === '/api/roles') {
        const body = await readBody(req);
        if (body.rank !== undefined && !docs.setRole(String(body.id), body.rank)) return send(res, 400, { error: '직급을 바꿀 수 없어요' });
        if (body.direct !== undefined && !docs.setDirect(String(body.id), body.direct)) return send(res, 400, { error: '지시 권한을 바꿀 수 없어요' });
        if (body.order) docs.moveOrder(String(body.id), body.order, allMembers().filter(m => docs.roleOf(m.id) === docs.roleOf(String(body.id)) && docs.teamOf(m.id) === docs.teamOf(String(body.id))).map(m => m.id));
        if (body.team !== undefined) {
          const t = String(body.team || '').trim();
          if (t && !teamList().includes(t)) return send(res, 400, { error: '목록에 있는 팀만 고를 수 있어요. 조직 화면에서 팀을 먼저 만들어 주세요' });
          docs.setTeam(String(body.id), t);
        }
      }
      return send(res, 200, { members: orgMembers(), ranks: docs.RANKS, rankList: docs.rankList(), rankLabels: docs.load().rankLabels, owner: docs.OWNER_RANK, teams: teamList(), me: store.getSettings().me || {}, reviewCount: docs.list().filter(d => d.status === '검토 중').length });
    }
    if (req.method === 'GET' && dp.length === 2) {
      const rev = `${docs.rev()}-${allMembers().length}-${(store.getSettings().me || {}).name || ''}`;
      if (url.searchParams.get('since') === rev) return send(res, 200, { same: true, rev });
      return send(res, 200, {
        rev,
        docs: docs.list().map(view), statuses: docs.STATUSES, kinds: docs.folders(), meeting: docs.meetingFolder(), ranks: docs.RANKS, rankList: docs.rankList(), owner: docs.OWNER_RANK,
        members: orgMembers(),
        me: store.getSettings().me || {}, // 문서함만 새로고침해도 내 캐릭터를 그릴 수 있게
        withdrawn: docs.withdrawnList().map(d => ({ no: d.no, title: d.title, authorName: d.authorName, at: d.withdrawn.at })),
      });
    }
    if (req.method === 'POST' && dp.length === 2) {
      const body = await readBody(req);
      if (!String(body.title || '').trim()) return send(res, 400, { error: '제목을 적어 주세요' });
      const assignee = body.assignee && allMembers().find(m => m.id === body.assignee);
      const roomId = (assignee && assignee.room) || body.room || (store.listRooms()[0] || {}).id;
      const d = docs.create({ title: body.title, body: body.body, kind: body.kind, author: 'me', authorName: meName,
        assignee: assignee ? assignee.id : null, assigneeName: assignee ? assignee.name : null, room: roomId,
        status: body.status || (assignee ? '진행 중' : '시작 전'), route: body.route || null });
      if (assignee) {
        systemNote(roomId, `${ga(meName)} 문서 D${d.no} "${d.title}"을(를) ${assignee.name}에게 맡겼어요.`);
        if (assignee.native) askAgent(roomId, assignee.id,
          `[문서함] 방 주인이 D${d.no} "${d.title}" 문서를 너에게 맡겼어. 아래 지시대로 내용을 써서 "[문서 수정 D${d.no}]" 다음 줄부터 적고, 끝나면 "[문서 제출 D${d.no}]"로 올려 줘.\n---\n${(d.body || '').slice(0, 6000)}\n---`,
          { what: `문서 D${d.no} ${d.title}` });
      }
      return send(res, 200, { doc: view(d) });
    }
    // POST /api/docs/folders { op: add|rename|remove, name, to } — 폴더 관리 (대표만)
    if (req.method === 'POST' && url.pathname === '/api/docs/folders') {
      const body = await readBody(req);
      const err = docs.folderOp(body.op, String(body.name || '').trim(), String(body.to || '').trim());
      if (err) return send(res, 400, { error: err });
      return send(res, 200, { ok: true, kinds: docs.folders(), meeting: docs.meetingFolder() });
    }
    // POST /api/docs/bulk { op: 'move' | 'delete', nos: number[], kind?: string } — 일괄 폴더 이동·삭제 (대표만)
    if (req.method === 'POST' && url.pathname === '/api/docs/bulk') {
      const body = await readBody(req);
      const nos = [...new Set((Array.isArray(body.nos) ? body.nos : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
      if (!nos.length) return send(res, 400, { error: '문서를 먼저 골라 주세요' });
      const targets = nos.map(n => docs.get(n)).filter(Boolean);
      if (!targets.length) return send(res, 404, { error: '고른 문서를 찾지 못했어요' });
      if (body.op === 'move') {
        const kind = String(body.kind || '').trim();
        if (!docs.folders().includes(kind)) return send(res, 400, { error: '없는 폴더예요' });
        let count = 0;
        for (const d of targets) if (docs.edit(d, { kind }, 'me', meName)) count++;
        return send(res, 200, { ok: true, count });
      }
      if (body.op === 'delete') {
        for (const d of targets) { delete d.deleteRequest; docs.remove(d, 'me', meName); }
        return send(res, 200, { ok: true, count: targets.length });
      }
      return send(res, 400, { error: '없는 작업이에요' });
    }
    // POST /api/docs/:no/restore — 회수된 문서 되살리기 (대표만)
    if (req.method === 'POST' && dp.length === 4 && dp[3] === 'restore') {
      const w = docs.getWithdrawn(dp[2]);
      if (!w) return send(res, 404, { error: '회수된 문서를 찾지 못했어요' });
      docs.restore(w, 'me', meName);
      systemNote(w.room || (store.listRooms()[0] || {}).id, `${ga(meName)} 회수된 문서 D${w.no} "${w.title}"을(를) 되살렸어요.`);
      return send(res, 200, { doc: view(w) });
    }
    const doc = dp[2] && docs.get(dp[2]);
    if (!doc) return send(res, 404, { error: '문서를 찾지 못했어요' });
    if (req.method === 'GET' && dp.length === 3) return send(res, 200, { doc: view(doc) });
    if (req.method === 'POST' && dp.length === 4) {
      const body = await readBody(req);
      const act = dp[3];
      let r = { ok: true };
      if (act === 'edit') {
        const assignee = body.assignee ? allMembers().find(m => m.id === body.assignee) : null;
        docs.edit(doc, { ...body, assignee: body.assignee === undefined ? undefined : (assignee ? assignee.id : null), assigneeName: assignee ? assignee.name : null }, 'me', meName);
        if (assignee && body.assignee !== undefined && assignee.native && doc.status === '진행 중') announceDoc(doc);
      } else if (act === 'submit') {
        if (doc.status === '기각') return send(res, 400, { error: '기각된 문서는 먼저 되살린 뒤 제출해 주세요' });
        if (docs.NO_APPROVAL.has(doc.status)) return send(res, 400, { error: '결재 없는 문서는 검토로 올리지 않아요' });
        docs.submit(doc, 'me', meName, memberIds()); announceDoc(doc);
      }
      else if (act === 'reject') { r = docs.reject(doc, 'me', meName, body.note); }
      else if (act === 'reopen') { r = docs.reopen(doc, 'me', meName); }
      else if (act === 'approve') { r = docs.approve(doc, 'me', meName, body.note, memberIds()); }
      else if (act === 'skip') { r = docs.skipReviewer(doc, 'me', meName, memberIds()); if (r.ok) announceDoc(doc); } // 부재 예외: 대표 승인으로 다음 결재자에게
      else if (act === 'changes') { r = docs.requestChanges(doc, 'me', meName, body.note); if (r.ok) announceDoc(doc); }
      else if (act === 'comment') {
        // 문서 댓글 맨 앞 "!대화창" "!문서:폴더": 부른 AI의 답할 곳 (기본은 이 문서 댓글)
        let text = String(body.text || '');
        const pr = routes.parseRoute(text, docs.folders(), docs.meetingFolder());
        const route = pr && pr.route && (pr.route.kind === 'chat' || pr.route.kind === 'doc') ? pr.route : null;
        if (route) text = pr.rest;
        const c = docs.addComment(doc, 'me', meName, text);
        if (c && route) { c.route = route; docs.saveDoc(doc); }
        docMentions(doc, 'me', meName, text, null, { route });
      }
      else if (act === 'delete') { delete doc.deleteRequest; docs.remove(doc, 'me', meName); }
      else if (act === 'delete-reject') { docs.rejectDelete(doc, 'me', meName, body.note); }
      else return send(res, 404, { error: '없는 작업이에요' });
      if (!r.ok) return send(res, 400, { error: r.error });
      if (act === 'approve' || act === 'changes' || act === 'reject' || act === 'reopen') {
        const roomId = doc.room || (store.listRooms()[0] || {}).id;
        const what = { approve: `"${doc.title}"을(를) 최종 승인했어요.`, changes: '에 수정을 요청했어요.', reject: `"${doc.title}"을(를) 기각했어요.`, reopen: '을(를) 기각에서 되살려 다시 진행으로 돌렸어요.' }[act];
        systemNote(roomId, `${ga(meName)} 문서 D${doc.no}${act === 'approve' || act === 'reject' ? ' ' : ''}${what}`);
      }
      if (act === 'delete' || act === 'delete-reject') {
        const roomId = doc.room || (store.listRooms()[0] || {}).id;
        systemNote(roomId, act === 'delete' ? `${ga(meName)} 문서 D${doc.no} "${doc.title}"을(를) 지웠어요.` : `${ga(meName)} 문서 D${doc.no} 삭제 요청을 거절했어요.`);
      }
      return send(res, 200, { doc: view(doc) });
    }
    return send(res, 404, { error: '없는 주소예요' });

  };
};
