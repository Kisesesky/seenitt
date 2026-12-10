// 대표님 글의 "!" 표시로 AI가 답할 곳을 정한다.
//   !대화창 · !댓글 · !문서 · !문서:기획 (= !기획) · !회의 (= !문서:회의) · !문서댓글 D21
// 맨 앞(앞 공백 허용)이나 말 중간의 공백·줄바꿈 뒤에서, 뒤에 공백·줄 끝이 올 때 인식한다.
//   말 중간에서는 정해진 명령 낱말만 (좋다!·!!·코드·인용 안은 그대로). 맨 앞의 모르는 명령은 { unknown }.
// 한 글에 하나만(처음 것), 그 낱말만 본문에서 뺀다. 화면(public/js/09-composer.js bangScan)도 같은 규칙.

const MEETING = '회의';

// 코드 블록·`코드`·인용 줄은 같은 길이의 공백으로 가린다 (위치는 그대로)
function maskCode(s) {
  return s.replace(/```[\s\S]*?(?:```|$)/g, x => x.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, x => ' '.repeat(x.length))
    .replace(/^[ \t]*>.*$/gm, x => ' '.repeat(x.length));
}
// 명령 낱말 하나 읽기 → { route, used } | { unknown }
function classify(tok, after, folders, meeting) {
  if (tok === '대화창') return { route: { kind: 'chat' }, used: 0 };
  if (tok === '댓글') return { route: { kind: 'comment' }, used: 0 };
  if (tok === '문서댓글') {
    const d = after.match(/^[ \t]+D?(\d{1,5})(?=\s|$)/i);
    if (!d) return { unknown: '!문서댓글 (문서 번호가 없어요 · 예: !문서댓글 D21)' };
    return { route: { kind: 'doccomment', docNo: Number(d[1]) }, used: d[0].length };
  }
  const na = tok.match(/^(공유|참고|안건)(?:[:：](.+))?$/);
  if (na) {
    const f = na[2] ? na[2].trim() : '일반';
    if (na[2] && !folders.includes(f)) return { unknown: `!${tok}` };
    return { route: { kind: 'doc', folder: f, noApproval: na[1] }, used: 0 };
  }
  const f = tok === '문서' ? '일반' : /^문서[:：]/.test(tok) ? tok.slice(3) : tok;
  if (f === MEETING || f === meeting) return { route: { kind: 'meeting', folder: meeting }, used: 0 };
  if (folders.includes(f)) return { route: { kind: 'doc', folder: f }, used: 0 };
  return { unknown: `!${tok}` };
}

// text → { route, rest } | { unknown: '!xxx' } | null
function parseRoute(text, folders, meeting = MEETING) {
  const s = String(text || '');
  const masked = maskCode(s);
  const re = /(^|\s)!([^\s!][^\s]*)(?=\s|$)/g;
  let m;
  while ((m = re.exec(masked))) {
    const at = m.index + m[1].length; // "!" 위치
    const tok = s.slice(at + 1, at + 1 + m[2].length);
    const after = s.slice(at + 1 + tok.length);
    const lead = !s.slice(0, at).trim();
    const r = classify(tok, after, folders || [], meeting);
    if (r.route) {
      const before = s.slice(0, at);
      const tail = after.slice(r.used);
      let rest;
      if (lead) rest = tail.replace(/^[ \t]+/, '').replace(/^\n/, '');
      else if (/^[ \t]*(\n|$)/.test(tail)) rest = before.replace(/[ \t]+$/, '') + tail.replace(/^[ \t]+/, '');
      else rest = before + tail.replace(/^[ \t]+/, '');
      return { route: r.route, rest, mid: !lead };
    }
    if (lead) return { unknown: r.unknown };
  }
  return null;
}

function routeLabel(r) {
  if (!r) return '';
  const docTag = r.noApproval || '문서';
  return {
    chat: '→ 대화창', comment: '→ 댓글', doc: `→ ${docTag}${r.folder && r.folder !== '일반' ? ` (${r.folder})` : ''}${r.docNo ? ` D${r.docNo}` : ''}`,
    meeting: `→ 회의${r.docNo ? ` D${r.docNo}` : ''}`, doccomment: `→ 문서댓글 D${r.docNo}`,
  }[r.kind] || '';
}

// AI에게 보일 '답할 곳' 안내 (no: 그 글 번호)
function routeHint(r, no) {
  if (!r) return '';
  if (r.kind === 'chat') return '→ 대화창에 새 글로 답하세요';
  if (r.kind === 'comment') return `→ #${no}에 댓글로 답하세요 ("[댓글 #${no}] 내용")`;
  if (r.kind === 'doc') {
    if (r.noApproval) return `→ 결재 없는 ${r.noApproval} 문서로 답하세요 ("[문서 ${r.noApproval}] 제목 (폴더: ${r.folder || '일반'})" 다음 줄부터 본문). 대화창엔 "D번호 올렸어요" 한 줄만`;
    return `→ 문서로 답하세요 ("[문서 작성] 제목 (폴더: ${r.folder || '일반'})" 다음 줄부터 본문). 대화창엔 "D번호 올렸어요" 한 줄만`;
  }
  if (r.kind === 'meeting' || r.kind === 'doccomment') return `→ D${r.docNo} 문서 댓글로 답하세요 ("[문서 댓글 D${r.docNo}] 내용"). 대화창에는 쓰지 마세요`;
  return '';
}

// 문서 제목: 첫 줄에서 #·**·@이름 같은 기호를 뗀다
function cleanTitle(text) {
  const line = String(text || '').split('\n').map(l => l.trim()).find(Boolean) || '';
  return line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|==|~~|`)/g, '').replace(/^#{1,6}\s*/, '')
    .replace(/@\S+/g, '').replace(/\[(마감|승인 요청)[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || '제목 없음';
}

module.exports = { parseRoute, routeLabel, routeHint, cleanTitle, maskCode, MEETING };
