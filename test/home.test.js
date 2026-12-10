const test = require('node:test');
const assert = require('node:assert/strict');
const createHome = require('../lib/home');

test('homeResponse: 증분 rev 분리 (same / partial ops / partial inbox / full)', async () => {
  let storeRev = 1;
  let docsRev = 1;
  let runtimeRev = 1;
  let checkAllCalls = 0;
  const status = { r1: {} };
  const tasks = { r1: [] };

  const room = {
    id: 'r1',
    name: '메인 방',
    messages: [
      { id: 'm1', author: 'claude', kind: 'text', text: '@나 확인 부탁해요', at: new Date().toISOString() },
    ],
    todos: [{ id: 't1', text: '배포 확인', done: false, createdAt: new Date().toISOString() }],
    schedules: [],
    guests: [],
    usage: {},
    callsSeen: [],
  };

  const home = createHome({
    store: {
      rev: () => storeRev,
      listRooms: () => [room],
      getSettings: () => ({}),
    },
    docs: {
      rev: () => docsRev,
      list: () => [],
      OWNER_RANK: 5,
    },
    agents: {
      list: [{ id: 'claude', name: '클로드' }],
      checkAll: async () => { checkAllCalls++; return [{ id: 'claude', ok: true }]; },
    },
    status,
    tasks,
    getRuntimeRev: () => runtimeRev,
    displayName: id => id,
    roomsSummary: () => [{ id: 'r1', name: '메인 방' }],
    taskView: () => [],
    observedInterval: () => 0,
    APPROVAL: /^\s*\[승인\s?요청\]\s*(.+)$/m,
  });

  // 1) 최초 전체 조회
  const full = await home.homeResponse('');
  assert.equal(full.same, undefined);
  assert.equal(full.partial, undefined);
  assert.equal(full.decisions.length, 1);
  assert.equal(full.agents.length, 1);
  assert.equal(checkAllCalls, 1);

  // 2) 변화 없음 -> same: true (agents.checkAll 호출 없음)
  const same = await home.homeResponse(full.rev);
  assert.equal(same.same, true);
  assert.equal(checkAllCalls, 1);

  // 3) 타이핑(운영)만 변경 -> partial: 'ops' (받은 일 decisions/todos 생략)
  status.r1.claude = 'thinking';
  const opsOnly = await home.homeResponse(full.rev);
  assert.equal(opsOnly.partial, 'ops');
  assert.equal(opsOnly.decisions, undefined);
  assert.equal(opsOnly.todos, undefined);
  assert.equal(opsOnly.agents[0].busy[0], '메인 방');
  assert.equal(checkAllCalls, 2);

  // 4) 문서(받은 일)만 변경 -> partial: 'inbox' (agents.checkAll 호출 없음!)
  docsRev++;
  const inboxOnly = await home.homeResponse(opsOnly.rev);
  assert.equal(inboxOnly.partial, 'inbox');
  assert.equal(inboxOnly.agents, undefined);
  assert.equal(inboxOnly.decisions.length, 1);
  assert.equal(checkAllCalls, 2);
});
