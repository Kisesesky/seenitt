const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 실제 data/를 건드리지 않도록 임시 디렉터리에서 lib/docs.js를 격리 로드
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seenit-docs-test-'));
process.env.SEENIT_DATA_DIR = tmpDir;
const docs = require('../lib/docs');

test.after(() => {
  delete process.env.SEENIT_DATA_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('lib/docs.js: 문서 생성·제출·결재선·승인·무결재(공유/참고/안건)', () => {
  const memberIds = ['me', 'a1', 'a3'];
  docs.setRole('a1', 1);
  docs.setRole('a3', 3);

  // 일반 결재 문서 생성 후 제출 → 과장(3) 단계로 올라감
  const d1 = docs.create({
    title: '주간 보고서', body: '내용입니다', kind: '보고',
    author: 'a1', authorName: '사원A', status: '진행 중',
  });
  assert.equal(d1.no, 1);
  const sub = docs.submit(d1, 'a1', '사원A', memberIds);
  assert.ok(!sub.error);
  assert.equal(d1.status, '검토 중');
  assert.equal(d1.stage, 3);

  // 과장 승인 → 대표(5) 단계, 대표 승인 → 완료
  const step1 = docs.approve(d1, 'a3', '과장B', '확인했습니다', memberIds);
  assert.ok(!step1.error);
  assert.equal(d1.stage, docs.OWNER_RANK);
  const step2 = docs.approve(d1, 'me', '나', '좋아요', memberIds);
  assert.ok(!step2.error);
  assert.equal(d1.status, '완료');

  // 무결재 문서 (공유)
  const d2 = docs.create({
    title: '공유 링크 모음', body: '참고 링크', kind: '일반',
    author: 'me', authorName: '나', status: '공유',
  });
  assert.equal(d2.status, '공유');
  assert.equal(d2.stage, null);
});

test('lib/docs.js: 회수·복구 및 폴더 추가·이름 변경·삭제', () => {
  const d = docs.create({
    title: '임시 초안', body: '초안', kind: '개발',
    author: 'me', authorName: '나', status: '진행 중',
  });
  const beforeCount = docs.list().length;
  const w = docs.withdraw(d, 'me', '나');
  assert.ok(!w.error);
  assert.equal(docs.list().length, beforeCount - 1);

  const restored = docs.restore(d, 'me', '나');
  assert.ok(!(restored && restored.error));
  assert.equal(docs.list().length, beforeCount);

  // 폴더 추가 → 이름 변경 → 삭제
  assert.ok(!docs.folderOp('add', '운영'));
  assert.ok(docs.folders().includes('운영'));
  assert.ok(!docs.folderOp('rename', '운영', '운영팀'));
  assert.ok(docs.folders().includes('운영팀'));
  assert.ok(!docs.folderOp('remove', '운영팀'));
  assert.ok(!docs.folders().includes('운영팀'));
});
