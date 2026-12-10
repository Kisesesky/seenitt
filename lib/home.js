// 홈 대시보드 집계 및 증분 rev 분리 (받은 일 inbox vs 운영 ops)
const MENTION_ME = /@(나|모두|all|everyone)(?![\w가-힣])/i;

module.exports = function createHome({
  store, docs, agents, status, tasks, getRuntimeRev,
  displayName, roomsSummary, taskView, observedInterval, APPROVAL,
}) {
  function homeInboxRev() {
    return `${store.rev()}.${docs.rev()}.${store.listRooms().length}`;
  }

  function homeOpsRev() {
    const rooms = store.listRooms();
    const st = rooms.map(r => Object.values(status[r.id] || {}).join(',')).join('|');
    const tSig = rooms.map(r => (tasks[r.id] || []).map(t => t.state[0]).join('')).join('|');
    return `${store.rev()}.${getRuntimeRev()}.${st}.${tSig}.${Math.floor(Date.now() / 60000)}`;
  }

  function homeStateRev() {
    return `${homeInboxRev()}|${homeOpsRev()}`;
  }

  function pickSummarizer(health) {
    const pref = store.getSettings().summarizer;
    const ok = id => (health || []).some(h => h.id === id && h.ok);
    if (pref && ok(pref)) return pref;
    return ['claude', 'gpt', 'gemini'].find(ok) || null;
  }

  function homeInboxData() {
    const rooms = store.listRooms();
    const mentions = [], todos = [], schedules = [];
    for (const r of rooms) {
      const noOf = m => r.messages.indexOf(m) + 1;
      r.messages.forEach(m => {
        if (m.author !== 'me' && !m.deleted && m.kind === 'text' && MENTION_ME.test(m.text || ''))
          mentions.push({ room: r.id, roomName: r.name, id: m.id, no: noOf(m), who: displayName(m.author), author: m.author, text: m.text.slice(0, 160), at: m.at });
      });
      for (const t of r.todos || []) if (!t.done) todos.push({ room: r.id, roomName: r.name, id: t.id, text: t.text, assignee: t.assignee ? displayName(t.assignee) : null, at: t.createdAt });
      for (const sc of r.schedules || []) if (sc.nextAt) schedules.push({ room: r.id, roomName: r.name, text: sc.text, nextAt: sc.nextAt, repeat: sc.repeat });
    }
    mentions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    // 대표 결정 대기: 승인 요청, 대표 차례 문서, 아직 확인 안 한 @나 호출(3일)
    const decisions = [];
    const since = Date.now() - 3 * 864e5;
    for (const r of rooms) {
      const seen = new Set(r.callsSeen || []);
      r.messages.forEach((m, i) => {
        if (m.deleted || m.kind !== 'text' || m.author === 'me') return;
        const base = { room: r.id, roomName: r.name, id: m.id, no: i + 1, who: displayName(m.author), author: m.author, text: (m.text || '').slice(0, 140), at: m.at, parent: m.parent || null };
        if (APPROVAL.test(m.text || '') && !m.approval) decisions.push({ type: 'approval', ...base });
        else if (MENTION_ME.test(m.text || '') && !seen.has(m.id) && Date.parse(m.at) > since) decisions.push({ type: 'call', ...base });
      });
    }
    const allDocs = docs.list();
    for (const d of allDocs) {
      if (d.deleteRequest) decisions.push({ type: 'delete', docNo: d.no, who: d.deleteRequest.whoName, author: d.deleteRequest.who, text: `${d.title}${d.deleteRequest.reason ? ` — ${d.deleteRequest.reason}` : ''}`, at: d.deleteRequest.at });
      else if (d.status === '검토 중' && d.stage === docs.OWNER_RANK) decisions.push({ type: 'doc', docNo: d.no, who: d.authorName, author: d.author, text: d.title, at: d.updatedAt });
    }
    decisions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    schedules.sort((a, b) => Date.parse(a.nextAt) - Date.parse(b.nextAt));
    return {
      rooms: roomsSummary(),
      mentions: mentions.slice(0, 30), decisions: decisions.slice(0, 40), todos, schedules: schedules.slice(0, 10),
      briefing: store.getSettings().briefing || null,
      docsForMe: allDocs.filter(d => d.status === '검토 중' && d.stage === docs.OWNER_RANK).map(d => ({ no: d.no, title: d.title, authorName: d.authorName, kind: d.kind, updatedAt: d.updatedAt })),
      docsCount: allDocs.reduce((o, d) => { o[d.status] = (o[d.status] || 0) + 1; return o; }, {}),
      lastMention: store.getSettings().lastMention || null,
    };
  }

  async function homeOpsData() {
    const health = await agents.checkAll();
    const rooms = store.listRooms();
    const today = new Date().toLocaleDateString('sv-SE');
    const work = [], guests = [];
    const usage = {}; // agentId -> 오늘 토큰
    for (const r of rooms) {
      for (const t of taskView(r)) {
        if (['waiting', 'running', 'waiting-guest'].includes(t.state) || (t.state === 'failed' && !t.retried))
          work.push({ room: r.id, roomName: r.name, id: t.id, agent: t.agent, name: t.name, state: t.state, what: t.what, at: t.startedAt || t.queuedAt, slow: t.slow, quiet: t.quiet, read: t.read, error: t.error });
      }
      for (const g of r.guests) {
        if (g.revoked) continue;
        guests.push({ room: r.id, roomName: r.name, id: g.id, name: g.name, look: g.look, app: g.app || null, photo: g.photo ? `/avatars/${g.photo}` : null,
          interval: g.interval || 1, observed: observedInterval(g.seenTimes), lastSeenAt: g.lastSeenAt || null, expired: Date.now() > Date.parse(g.expiresAt) });
      }
      for (const [id, u] of Object.entries(r.usage || {})) if (u.day === today) usage[id] = (usage[id] || 0) + (u.today || 0);
    }
    return {
      agents: agents.list.map(a => {
        const h = health.find(x => x.id === a.id) || {};
        const busy = rooms.filter(r => (status[r.id] || {})[a.id] === 'thinking').map(r => r.name);
        const look = rooms.map(r => (r.looks || {})[a.id]).find(Boolean) || null;
        const photo = rooms.map(r => (r.photos || {})[a.id]).find(Boolean) || null;
        return { id: a.id, name: a.name, ok: !!h.ok, detail: h.detail || '', busy, today: usage[a.id] || 0, look, photo };
      }),
      guests, work, summarizer: pickSummarizer(health),
    };
  }

  async function homeView() {
    const [inbox, ops] = [homeInboxData(), await homeOpsData()];
    return { rev: homeStateRev(), ...inbox, ...ops };
  }

  // ?since=inboxRev|opsRev 증분 응답 생성
  async function homeResponse(since = '') {
    const iRev = homeInboxRev(), oRev = homeOpsRev(), rev = `${iRev}|${oRev}`;
    if (since === rev) return { same: true, rev };
    const sep = since.indexOf('|');
    const prevI = sep >= 0 ? since.slice(0, sep) : '';
    const prevO = sep >= 0 ? since.slice(sep + 1) : '';
    if (prevI && prevI === iRev) return { partial: 'ops', rev, ...(await homeOpsData()) };
    if (prevO && prevO === oRev) return { partial: 'inbox', rev, ...homeInboxData() };
    const view = await homeView();
    return { rev: view.rev || rev, ...view };
  }

  return { MENTION_ME, homeInboxRev, homeOpsRev, homeStateRev, homeInboxData, homeOpsData, homeView, homeResponse, pickSummarizer };
};
