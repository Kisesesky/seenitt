const test = require('node:test');
const assert = require('node:assert/strict');
const createProfileSearchApi = require('../lib/profile-search-api');

function mockRes() {
  let code = 0, body = '';
  return {
    writeHead(c) { code = c; },
    end(s) { body = s || ''; },
    get status() { return code; },
    json() { return JSON.parse(body); },
  };
}

test('lib/profile-search-api.js: GET /api/search 전체 방 검색·삭제 필터·최신순 정렬', async () => {
  const rooms = [
    {
      id: 'general', name: '일반',
      messages: [
        { id: 'm1', author: 'me', kind: 'text', text: '프로젝트 디자인 리뷰 일정 공유', at: '2026-12-10T01:00:00Z' },
        { id: 'm2', author: 'gpt', kind: 'text', text: '삭제된 디자인 메모', deleted: true, at: '2026-12-10T02:00:00Z' },
        { id: 'm3', author: 'system', kind: 'system', text: '시스템 디자인 안내', at: '2026-12-10T03:00:00Z' },
      ],
    },
    {
      id: 'dev', name: '개발방',
      messages: [
        { id: 'm4', author: 'claude', kind: 'text', text: '디자인 시스템 토큰 정리 완료', parent: 'm0', at: '2026-12-10T04:00:00Z' },
      ],
    },
  ];
  const handler = createProfileSearchApi({
    store: { listRooms: () => rooms },
    docs: {}, agents: { list: [] }, access: { isLocal: () => true },
    AVATAR_DIR: '', SHAPES: [], COLORS: [],
    displayName: a => (a === 'me' ? '나' : a),
    systemNote: () => {}, roomView: () => ({}),
  });

  // 1글자는 빈 결과
  const rShort = mockRes();
  await handler({ method: 'GET' }, rShort, new URL('http://localhost/api/search?q=디'));
  assert.equal(rShort.status, 200);
  assert.deepEqual(rShort.json().hits, []);

  // 2글자 이상 검색: 삭제·시스템 메시지 제외, 최신순 정렬
  const rHit = mockRes();
  await handler({ method: 'GET' }, rHit, new URL('http://localhost/api/search?q=디자인'));
  assert.equal(rHit.status, 200);
  const hits = rHit.json().hits;
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, 'm4');
  assert.equal(hits[0].room, 'dev');
  assert.equal(hits[0].parent, 'm0');
  assert.equal(hits[1].id, 'm1');
  assert.equal(hits[1].room, 'general');
});
