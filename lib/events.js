// SSE(EventSource) 실시간 변경 알림 버스 (의존성 0개)
// 상태가 바뀔 때 연결된 브라우저에 tick 이벤트를 밀어 주어 1.5초 폴링 부하와 지연을 줄인다.
module.exports = function createEventBus({ heartbeatMs = 25000, coalesceMs = 40 } = {}) {
  const clients = new Set();
  let timer = null;
  let pendingSig = null;

  const hb = setInterval(() => {
    for (const res of clients) {
      try { res.write(': ping\n\n'); } catch (_) { clients.delete(res); }
    }
  }, heartbeatMs);
  if (hb.unref) hb.unref();

  function flush() {
    timer = null;
    if (pendingSig === null) return;
    const payload = `event: tick\ndata: ${JSON.stringify({ rev: pendingSig })}\n\n`;
    pendingSig = null;
    for (const res of clients) {
      try { res.write(payload); } catch (_) { clients.delete(res); }
    }
  }

  function emit(sig = String(Date.now())) {
    pendingSig = sig;
    if (!clients.size) { pendingSig = null; return; }
    if (!timer) {
      timer = setTimeout(flush, coalesceMs);
      if (timer.unref) timer.unref();
    }
  }

  function handle(req, res, initialSig = '') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 3000\n`);
    if (initialSig) res.write(`event: hello\ndata: ${JSON.stringify({ rev: initialSig })}\n\n`);
    else res.write(': connected\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
  }

  function closeAll() {
    clearInterval(hb);
    if (timer) { clearTimeout(timer); timer = null; }
    for (const res of clients) {
      try { res.end(); } catch (_) {}
    }
    clients.clear();
  }

  return { handle, emit, closeAll, count: () => clients.size };
};
