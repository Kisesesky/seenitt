const test = require('node:test');
const assert = require('node:assert/strict');
const makeFlow = require('../lib/room-flow');

function createHarness() {
  const agentsMock = {
    list: [
      { id: 'a1', name: '키링', aliases: [] },
      { id: 'a2', name: '지피', aliases: ['GPT'] },
      { id: 'a3', name: '클로드', aliases: [] },
      { id: 'a4', name: '제미', aliases: [] },
      { id: 'a5', name: '미제출자', aliases: [] },
    ],
    mentionTokens: text => (text.match(/@([^\s@.,!?]+)/g) || []).map(s => s.slice(1)),
    nameHit: (tok, name) => tok.toLowerCase() === name.toLowerCase(),
  };

  const docsList = [
    { no: 10, title: '무관한 보고서', body: '본문', authorName: '미제출자', createdAt: '2026-12-10T10:05:00Z', comments: [] },
    { no: 11, title: '검토안', body: '#1 에 대한 답변입니다', authorName: '지피', createdAt: '2026-12-10T10:06:00Z', comments: [] },
    { no: 12, title: '연결 문서', body: '본문', authorName: '클로드', createdAt: '2026-12-10T10:07:00Z', source: { msgId: 'm1' }, comments: [] },
    {
      no: 13, title: '기존 문서', body: '예전 문서', authorName: '키링', createdAt: '2026-12-10T09:00:00Z',
      comments: [
        { whoName: '제미', text: '#1 관련 의견 남깁니다', at: '2026-12-10T10:08:00Z' },
        { whoName: '미제출자', text: '#1 마감 전 댓글', at: '2026-12-10T09:50:00Z' },
      ],
    },
  ];

  const docsMock = {
    list: () => docsList,
    get: no => docsList.find(d => d.no === no) || null,
    groupNames: () => [],
    labelOf: () => '팀원',
    teamOf: () => '',
  };

  const flow = makeFlow({
    store: { listRooms: () => [] },
    agents: agentsMock,
    guests: { listGuests: () => [] },
    docs: docsMock,
    displayName: id => (agentsMock.list.find(a => a.id === id) || { name: id }).name,
    displayNameOf: () => '',
    guestIds: () => [],
    systemNote: () => {},
  });

  return { flow };
}

test('deadlineStatus: 무관 문서는 제외하고 #N·source 문서와 #N 문서 댓글은 제출로 집계', () => {
  const { flow } = createHarness();
  const room = {
    id: 'r1',
    agents: ['a1', 'a2', 'a3', 'a4', 'a5'],
    messages: [
      { id: 'm1', author: 'me', kind: 'text', at: '2026-12-10T10:00:00Z', text: '[마감 30분] @키링 @지피 @클로드 @제미 @미제출자 의견 주세요' },
      { id: 'm2', parent: 'm1', author: 'a1', kind: 'text', at: '2026-12-10T10:02:00Z', text: '#1 확인했습니다' },
      { id: 'm3', author: 'a2', kind: 'text', at: '2026-12-10T10:03:00Z', text: '#1 문서 올릴게요' },
    ],
  };

  const st = flow.deadlineStatus(room, room.messages[0], ['나', '키링', '지피', '클로드', '제미', '미제출자']);
  assert.deepEqual(st.missing, ['미제출자']);
  assert.deepEqual(st.counts, { comment: 1, msg: 1, doc: 2, docComment: 1 });
  assert.equal(st.evidence['키링'].length, 1);
  assert.equal(st.evidence['키링'][0].kind, 'comment');
  assert.equal(st.evidence['지피'].length, 2);
  assert.equal(st.evidence['클로드'][0].label, 'D12');
  assert.equal(st.evidence['제미'][0].label, 'D13 댓글');
});

test('deadlineStatus: [마감] 앞 멘션은 보고 대상(reportTo)으로 분리', () => {
  const { flow } = createHarness();
  const room = {
    id: 'r1',
    agents: ['a1', 'a5'],
    messages: [
      { id: 'm1', author: 'me', kind: 'text', at: '2026-12-10T10:00:00Z', text: '@키링 [마감 10분] @미제출자 보고서 제출' },
    ],
  };

  const st = flow.deadlineStatus(room, room.messages[0], ['나', '키링', '미제출자']);
  assert.deepEqual(st.called, ['미제출자']);
  assert.deepEqual(st.reportTo, ['키링']);
  assert.deepEqual(st.missing, ['미제출자']);
});

test('approvalText: [승인 요청] 문구 추출', () => {
  const { flow } = createHarness();
  assert.equal(flow.approvalText('[승인 요청] 프로덕션 배포 진행할까요?'), '프로덕션 배포 진행할까요?');
  assert.equal(flow.approvalText('일반 메시지'), '');
});
