const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRoute, cleanTitle } = require('../lib/routes');

const FOLDERS = ['회의', '기획', '디자인', '개발', '보고', '개발요청', '일반'];

test('parseRoute: 기본 명령 (!대화창, !댓글, !문서, !문서:폴더, 단축 폴더)', () => {
  assert.deepEqual(parseRoute('!대화창 요약해 줘', FOLDERS), { route: { kind: 'chat' }, rest: '요약해 줘', mid: false });
  assert.deepEqual(parseRoute('!댓글 @키링 의견 줘', FOLDERS), { route: { kind: 'comment' }, rest: '@키링 의견 줘', mid: false });
  assert.deepEqual(parseRoute('!문서:개발 API 정리', FOLDERS), { route: { kind: 'doc', folder: '개발' }, rest: 'API 정리', mid: false });
  assert.deepEqual(parseRoute('!기획 로드맵 작성', FOLDERS), { route: { kind: 'doc', folder: '기획' }, rest: '로드맵 작성', mid: false });
});

test('parseRoute: 무결재 문서 (!공유, !참고, !안건) 및 !회의, !문서댓글 D번호', () => {
  assert.deepEqual(parseRoute('!공유 회의 링크', FOLDERS), { route: { kind: 'doc', folder: '일반', noApproval: '공유' }, rest: '회의 링크', mid: false });
  assert.deepEqual(parseRoute('!참고:개발 스펙 문서', FOLDERS), { route: { kind: 'doc', folder: '개발', noApproval: '참고' }, rest: '스펙 문서', mid: false });
  assert.deepEqual(parseRoute('!회의 아침 회의', FOLDERS), { route: { kind: 'meeting', folder: '회의' }, rest: '아침 회의', mid: false });
  assert.deepEqual(parseRoute('!문서댓글 D21 검토 부탁', FOLDERS), { route: { kind: 'doccomment', docNo: 21 }, rest: '검토 부탁', mid: false });
});

test('parseRoute: 말 중간 명령 허용 및 코드블록·인용·감탄문 무시', () => {
  const mid = parseRoute('@지피티 !문서:개발 정리해 줘', FOLDERS);
  assert.deepEqual(mid.route, { kind: 'doc', folder: '개발' });
  assert.equal(mid.mid, true);
  assert.equal(mid.rest, '@지피티 정리해 줘');

  assert.equal(parseRoute('정말 좋다! 최고야!!', FOLDERS), null);
  assert.equal(parseRoute('```\n!댓글 무시\n```', FOLDERS), null);
  assert.equal(parseRoute('> !문서 인용 안은 무시', FOLDERS), null);
  assert.ok(parseRoute('!없는명령 테스트', FOLDERS).unknown);
});

test('cleanTitle: 마크다운 기호·멘션·마감 태그 제거', () => {
  assert.equal(cleanTitle('## **@키링 [마감 30분] 주간 보고**'), '주간 보고');
});
