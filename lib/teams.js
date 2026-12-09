// 팀 목록: data/teams.json 에 따로 저장한다 (문서 데이터와 동시에 써서 덮어쓰는 일을 막기 위해).
// 멤버가 어느 팀인지는 지금처럼 docs.json 의 teams(멤버 → 팀 이름)에 있다.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'teams.json');

function load(seed = []) {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')).list || []; } catch (_) {
    const list = [...new Set(seed.filter(Boolean))].sort();
    save(list);
    return list;
  }
}
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ list }, null, 2));
  fs.renameSync(tmp, FILE);
}

// 쓸 수 없는 팀 이름인지 (@팀 호출이 다른 것과 겹치지 않게)
function badName(name, { reserved = [], members = [], list = [], except = null } = {}) {
  const n = String(name || '').trim();
  if (!n) return '팀 이름을 적어 주세요';
  if (n.length > 12 || /[\s@#[\]]/.test(n)) return '팀 이름은 띄어쓰기·@·#·괄호 없이 12자까지예요';
  const low = n.toLowerCase();
  if (['나', '모두', '대표', 'all', 'everyone', ...reserved].some(x => String(x).toLowerCase() === low)) return `"${n}"은(는) 직급·나·모두와 겹쳐요`;
  if (members.some(x => String(x).toLowerCase() === low)) return `"${n}"은(는) 멤버 이름과 겹쳐요`;
  if (list.some(x => x !== except && x.toLowerCase() === low)) return `"${n}" 팀은 이미 있어요`;
  return null;
}

module.exports = { load, save, badName };
