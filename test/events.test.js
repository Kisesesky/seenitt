const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const createEventBus = require('../lib/events');

test('lib/events.js: SSE 연결·병합 emit·연결 종료 정리', async () => {
  const bus = createEventBus({ heartbeatMs: 60000, coalesceMs: 10 });
  const req = new EventEmitter();
  const chunks = [];
  let head = null;
  const res = {
    writeHead(code, headers) { head = { code, headers }; },
    write(s) { chunks.push(s); },
    end() {},
  };

  bus.handle(req, res, '1.1.1');
  assert.equal(head.code, 200);
  assert.match(head.headers['Content-Type'], /text\/event-stream/);
  assert.equal(bus.count(), 1);
  assert.ok(chunks.some(c => c.includes('event: hello') && c.includes('1.1.1')));

  // 짧은 시간 내 연속 emit은 마지막 sig 1회로 병합 전송
  bus.emit('1.1.2');
  bus.emit('1.1.3');
  await new Promise(r => setTimeout(r, 30));
  const ticks = chunks.filter(c => c.includes('event: tick'));
  assert.equal(ticks.length, 1);
  assert.ok(ticks[0].includes('1.1.3'));

  // 클라이언트 종료 시 자동 제거
  req.emit('close');
  assert.equal(bus.count(), 0);
  bus.closeAll();
});
