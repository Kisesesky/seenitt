// 글 앞에 "[댓글 #60]"을 붙이면 #60번 글의 댓글로 들어간다.
// 보내기 도구가 글자(text)만 보낼 수 있는 AI도 댓글을 달 수 있게 하려는 것.
// 한 번에 여러 글에 댓글을 달 수도 있다:
//   [댓글 #60] 출석했어요
//   [댓글 #61] 저도 같은 생각이에요

const MARK = /^\s*\[댓글\s*#?(\d+)\s*\]\s*/;

// → [{ reply: 60 | null, text }]
function splitComments(text) {
  const out = [];
  let cur = { reply: null, lines: [] };
  for (const line of String(text || '').split('\n')) {
    const m = line.match(MARK);
    if (m) {
      if (cur.lines.join('\n').trim()) out.push(cur);
      cur = { reply: Number(m[1]), lines: [line.replace(MARK, '')] };
    } else {
      cur.lines.push(line);
    }
  }
  if (cur.lines.join('\n').trim()) out.push(cur);
  return out.map(c => ({ reply: c.reply, text: c.lines.join('\n').trim() }));
}

// 댓글을 달 원글 찾기. 댓글 번호를 주면 그 댓글이 달린 원글로 (댓글의 댓글은 없음).
function rootOf(room, no) {
  const m = no ? room.messages[no - 1] : null;
  if (!m || m.deleted || m.kind === 'system') return null;
  if (m.parent) return room.messages.find(x => x.id === m.parent) || null;
  return m;
}

module.exports = { splitComments, rootOf };
