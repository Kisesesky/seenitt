// 운영 상태 진단(GET /api/health) 및 전체 데이터 백업·내보내기(GET /api/backup?format=json|md)
const { sendJson } = require('./http-util');

module.exports = function createOpsApi({ store, docs, access, tunnel, events, PORT, startedAt }) {
  function buildMarkdownBackup() {
    const now = new Date().toISOString();
    const lines = [`# SeenIt 전체 백업`, ``, `- 생성 시각: ${now}`, ``];

    lines.push(`## 채팅방 (${store.listRooms().length}개)`, ``);
    for (const r of store.listRooms()) {
      lines.push(`### ${r.name} (\`${r.id}\`)`, ``);
      if (r.memories && r.memories.length) {
        lines.push(`#### 기억`);
        for (const mem of r.memories) lines.push(`- ${mem.text}`);
        lines.push(``);
      }
      if (r.todos && r.todos.length) {
        lines.push(`#### 할 일`);
        for (const t of r.todos) lines.push(`- [${t.done ? 'x' : ' '}] ${t.text}`);
        lines.push(``);
      }
      lines.push(`#### 대화 (${r.messages.filter(m => !m.deleted).length}건)`);
      for (const m of r.messages) {
        if (m.deleted || m.kind === 'gone') continue;
        lines.push(`- **${m.author}** (${m.at || ''}): ${(m.text || '').replace(/\n/g, '  \n  ')}`);
      }
      lines.push(``);
    }

    const docList = docs.list();
    lines.push(`## 문서함 (${docList.length}건)`, ``);
    for (const d of docList) {
      lines.push(`### D${d.no}. ${d.title}`, ``);
      lines.push(`- 폴더: ${d.kind || '일반'} · 상태: ${d.status || ''} · 작성자: ${d.authorName || d.author || ''}`, ``);
      if (d.body) lines.push(d.body, ``);
    }
    return lines.join('\n');
  }

  return async function handleOpsApi(req, res, url) {
    // GET /api/health — 서버 가동 시간·메모리·SSE 연결·외부 터널 상태 진단
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const local = access.isLocal(req);
      const phoneInfo = access.info(PORT);
      return sendJson(res, 200, {
        ok: true,
        startedAt,
        uptimeSec: Math.floor(process.uptime()),
        memoryMB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        rooms: store.listRooms().length,
        docs: docs.list().length,
        sseClients: events.count(),
        tunnel: tunnel.info(),
        phone: local ? { on: phoneInfo.on, urls: phoneInfo.urls } : { on: phoneInfo.on },
      });
    }

    // GET /api/backup?format=json|md — 전체 방·문서·설정 백업 다운로드 (맥에서만)
    if (req.method === 'GET' && url.pathname === '/api/backup') {
      if (!access.isLocal(req)) return sendJson(res, 403, { error: '전체 백업은 맥에서만 내려받을 수 있어요' });
      const format = String(url.searchParams.get('format') || 'json').toLowerCase();
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'md' || format === 'markdown') {
        const md = buildMarkdownBackup();
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="seenit-backup-${stamp}.md"`,
          'Cache-Control': 'no-store',
        });
        res.end(md);
        return true;
      }
      const payload = {
        exportedAt: new Date().toISOString(),
        version: 1,
        settings: store.getSettings(),
        rooms: store.listRooms(),
        docs: docs.list(),
        folders: docs.folders(),
        ranks: docs.rankList(),
      };
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="seenit-backup-${stamp}.json"`,
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(payload, null, 2));
      return true;
    }

    return false;
  };
};
