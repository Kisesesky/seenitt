// 대표님 글 맨 앞의 "!" 표시로 AI가 답할 곳을 정한다.
//   !대화창 · !댓글 · !문서 · !문서:기획 (= !기획) · !회의 (= !문서:회의) · !문서댓글 D21
// 글 맨 앞에서, 뒤에 공백이나 줄 끝이 올 때만 인식한다 (!! 같은 감탄은 무시). 한 글에 하나만.

const MEETING = '회의';

// text → { route, rest } | { unknown: '!xxx' } | null
function parseRoute(text, folders) {
  const s = String(text || '');
  const m = s.match(/^!([^\s!][^\s]*)(?=\s|$)/);
  if (!m) return null;
  const tok = m[1];
  let rest = s.slice(m[0].length);
  let route = null;
  if (tok === '대화창') route = { kind: 'chat' };
  else if (tok === '댓글') route = { kind: 'comment' };
  else if (tok === '문서댓글') {
    const d = rest.match(/^\s+D?(\d{1,5})(?=\s|$)/i);
    if (!d) return { unknown: '!문서댓글 (문서 번호가 없어요 · 예: !문서댓글 D21)' };
    route = { kind: 'doccomment', docNo: Number(d[1]) };
    rest = rest.slice(d[0].length);
  } else {
    const f = tok === '문서' ? '일반' : tok.startsWith('문서:') || tok.startsWith('문서：') ? tok.slice(3) : tok;
    if (f === MEETING) route = { kind: 'meeting', folder: MEETING };
    else if (folders.includes(f) && (tok === '문서' || tok !== f || f !== '일반')) route = { kind: 'doc', folder: f };
    else return { unknown: `!${tok}` };
  }
  return { route, rest: rest.replace(/^[ \t]+/, '').replace(/^\n/, '') };
}

function routeLabel(r) {
  if (!r) return '';
  return {
    chat: '→ 대화창', comment: '→ 댓글', doc: `→ 문서${r.folder && r.folder !== '일반' ? ` (${r.folder})` : ''}${r.docNo ? ` D${r.docNo}` : ''}`,
    meeting: `→ 회의${r.docNo ? ` D${r.docNo}` : ''}`, doccomment: `→ 문서댓글 D${r.docNo}`,
  }[r.kind] || '';
}

// AI에게 보일 '답할 곳' 안내 (no: 그 글 번호)
function routeHint(r, no) {
  if (!r) return '';
  if (r.kind === 'chat') return '→ 대화창에 새 글로 답하세요';
  if (r.kind === 'comment') return `→ #${no}에 댓글로 답하세요 ("[댓글 #${no}] 내용")`;
  if (r.kind === 'doc') return `→ 문서로 답하세요 ("[문서 작성] 제목 (폴더: ${r.folder || '일반'})" 다음 줄부터 본문). 대화창엔 "D번호 올렸어요" 한 줄만`;
  if (r.kind === 'meeting' || r.kind === 'doccomment') return `→ D${r.docNo} 문서 댓글로 답하세요 ("[문서 댓글 D${r.docNo}] 내용"). 대화창에는 쓰지 마세요`;
  return '';
}

// 문서 제목: 첫 줄에서 #·**·@이름 같은 기호를 뗀다
function cleanTitle(text) {
  const line = String(text || '').split('\n').map(l => l.trim()).find(Boolean) || '';
  return line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|==|~~|`)/g, '').replace(/^#{1,6}\s*/, '')
    .replace(/@\S+/g, '').replace(/\[(마감|승인 요청)[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || '제목 없음';
}

module.exports = { parseRoute, routeLabel, routeHint, cleanTitle, MEETING };
