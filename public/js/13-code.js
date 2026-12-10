// ── '코드' 탭: GitHub 저장소(push한 코드)를 방 안에서 본다. 읽기 전용 ──
// 서버가 GitHub를 대신 부르고(토큰은 서버에만), 커밋 SHA 기준으로 캐시한다.
// 화면: 저장소 줄(브랜치 알약) · 최근 커밋 띠 · 파일 트리 · 폴더 표(+README) / 파일(빵부스러기·머리 띠·줄 번호·문법 색)
const code = { data: null, sha: null, diffSha: null, diffOpen: new Set(), commitsCache: new Map(), path: null, dir: '', lines: null, text: '', open: new Set(), filter: '', mark: null, mode: 'dir', md: 'preview' };

const CI = {
  dir: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3.5 6.5a1 1 0 0 1 1-1h4.6l2 2h8.4a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/></svg>',
  dirOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3.5 17.5v-11a1 1 0 0 1 1-1h4.6l2 2h7.4a1 1 0 0 1 1 1v1.5"/><path d="M3.5 17.5l2.4-6.3a1 1 0 0 1 .9-.7h13.7a.6.6 0 0 1 .6.8l-2.3 6.2a1 1 0 0 1-.9.5H3.5z"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M6.5 3.5h7.5l4.5 4.5v12.5h-12z"/><path d="M13.5 3.5V8.5h5"/></svg>',
  branch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="5.5" r="2"/><circle cx="7" cy="18.5" r="2"/><circle cx="17" cy="8" r="2"/><path d="M7 7.5v9M17 10c0 3.5-4 3.5-8.5 6.5"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10l5 5 5-5"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 4.5h6v6M19.5 4.5l-8 8M17.5 14v4.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1H10"/></svg>',
};
const fmtBytes = n => (n < 1024 ? `${n}B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1).replace(/\.0$/, '')}KB` : `${(n / 1048576).toFixed(1)}MB`);
const repoName = () => ((code.data && code.data.repo) || '').split('/').pop() || '저장소';
const codeTree = () => (code.data && code.data.tree) || [];

// ── 코드 정식 탭: 홈·문서함·조직·방과 동일한 레벨로 전환 ──
async function openCode(path = null, line = null, lineEnd = null) {
  setRooms(false);
  if (homeOn) { homeOn = false; document.body.classList.remove('home'); $('home').hidden = true; }
  if (docsOn) leaveDocs();
  if (typeof leaveOrg === 'function' && orgOn) leaveOrg();
  codeOn = true;
  $('code-view').hidden = false;
  document.body.classList.add('code-open');
  document.body.classList.remove('thread-open', 'notes-open', 'friends-open');
  history.replaceState(null, '', '#code');
  document.title = '코드 · SeenIt';
  ui.view = 'code'; saveUi();
  syncCodeNav();
  if (!code.data || code.data.error) await loadCode(!!(code.data && code.data.error));
  if (path) await showCodeFile(path, line, lineEnd);
}
function closeCode() {
  if (!codeOn) return;
  codeOn = false;
  $('code-view').hidden = true;
  document.body.classList.remove('code-open', 'code-tree-open');
  syncCodeNav();
}
function syncCodeNav() {
  $('code-row').classList.toggle('active', codeOn);
  $('rail-code').classList.toggle('on', codeOn);
  roomsKey = '';
  if (roomsList.length) renderRooms(roomsList);
  if (typeof syncMobNav === 'function') syncMobNav();
}

const skeleton = n => `<div class="code-sk">${Array.from({ length: n }, (_, i) => `<i style="width:${40 + ((i * 37) % 50)}%"></i>`).join('')}</div>`;
const codeError = (title, why, retry) => `<div class="code-empty"><b>${esc(title)}</b><p class="muted">${esc(why)}</p><button type="button" class="ghost small round" data-retry="${retry}">다시 시도</button></div>`;
let codeLoadSeq = 0;
async function loadCode(fresh = false) {
  $('code-tree').innerHTML = skeleton(10);
  $('code-main').innerHTML = skeleton(14);
  const q = new URLSearchParams();
  if (code.sha && !fresh) q.set('sha', code.sha);
  if (fresh) { q.set('fresh', '1'); code.commitsCache.clear(); }
  const asked = code.sha;
  const seq = ++codeLoadSeq;
  const d = await fetch(`/api/code?${q}`).then(r => r.json()).catch(() => ({ error: '서버에 연결하지 못했어요', commits: [], tree: [] }));
  if (seq !== codeLoadSeq || code.sha !== asked) return; // 커밋을 빠르게 바꾸면 늦게 온 옛 응답은 버린다
  code.data = d;
  code.sha = d.sha || null;
  drawCodeHead();
  if (d.error) {
    $('code-tree').innerHTML = '';
    $('code-main').innerHTML = codeError('코드를 불러오지 못했어요', d.error, 'load');
    return;
  }
  if (code.path && codeTree().some(x => x.path === code.path)) await showCodeFile(code.path, null, null, true);
  else await showCodeDir(nodeAt(code.dir) ? code.dir : '');
}

function drawCodeHead() {
  const d = code.data || {};
  const [owner, name] = (d.repo || '/').split('/');
  $('code-repo').innerHTML = d.repo ? `<span class="muted">${esc(owner)} /</span> <b>${esc(name)}</b>` : '<b>코드</b>';
  $('code-branch').innerHTML = `${CI.branch}<span>${esc(d.branch || 'main')}</span>${CI.down}`;
  $('code-branch').hidden = !d.repo;
  $('code-settings').hidden = !d.canEdit;
  $('code-latest').hidden = true;
}
function latestBarHtml() {
  const commits = (code.data && code.data.commits) || [];
  const c = commits.find(x => x.sha === code.sha);
  if (!c) return '';
  return `<button type="button" class="code-latest" data-commits="1" title="커밋 목록"><span class="cm">${esc(c.message)}</span><code>${c.short}</code><span class="muted">${esc(ago(c.at))}${c.sha === (commits[0] || {}).sha ? '' : ' · 지난 커밋'}</span><span class="cn">최근 커밋 ${commits.length}개</span></button>`;
}

// ── 파일 트리: 폴더 먼저, 이름순. 아이콘 + 들여쓰기 안내선 ──
function buildTree() {
  const root = { dirs: {}, files: [] };
  for (const x of codeTree()) {
    let node = root;
    for (const p of x.path.split('/').slice(0, -1)) node = node.dirs[p] = node.dirs[p] || { dirs: {}, files: [] };
    node.files.push(x);
  }
  return root;
}
function nodeAt(dir) {
  let node = buildTree();
  for (const p of dir ? dir.split('/') : []) { node = node.dirs[p]; if (!node) return null; }
  return node;
}
function drawCodeTree() {
  const f = code.filter.trim().toLowerCase();
  if (f) {
    const hits = codeTree().filter(x => x.path.toLowerCase().includes(f)).slice(0, 200);
    $('code-tree').innerHTML = hits.map(x => `<button type="button" class="ct-row ${x.path === code.path ? 'on' : ''}" data-path="${esc(x.path)}" title="${esc(x.path)}" style="--d:0">${CI.file}<span>${esc(x.path)}</span></button>`).join('') || '<div class="w-empty">없어요</div>';
    return;
  }
  const draw = (node, prefix, depth) => Object.keys(node.dirs).sort().map(name => {
    const full = prefix + name;
    const open = code.open.has(full);
    const here = code.mode === 'dir' && code.dir === full;
    return `<button type="button" class="ct-row dir ${here ? 'on' : ''}" data-dir="${esc(full)}" style="--d:${depth}" aria-expanded="${open}">${open ? CI.dirOpen : CI.dir}<span>${esc(name)}</span></button>${open ? draw(node.dirs[name], full + '/', depth + 1) : ''}`;
  }).join('') + node.files.map(x => x.path).sort().map(p => `<button type="button" class="ct-row ${p === code.path && code.mode === 'file' ? 'on' : ''}" data-path="${esc(p)}" style="--d:${depth}">${CI.file}<span>${esc(p.split('/').pop())}</span></button>`).join('');
  $('code-tree').innerHTML = (code.data && code.data.truncated ? '<div class="w-empty">파일이 많아 GitHub가 일부만 보내 줬어요</div>' : '') + (draw(buildTree(), '', 0) || '<div class="w-empty">파일이 없어요</div>');
}
const openParents = p => p.split('/').slice(0, -1).forEach((_, i, a) => code.open.add(a.slice(0, i + 1).join('/')));
function crumbs(path) {
  const parts = path ? path.split('/') : [];
  const segs = [parts.length ? `<button type="button" data-crumb="">${esc(repoName())}</button>` : `<b>${esc(repoName())}</b>`];
  parts.forEach((p, i) => segs.push(i === parts.length - 1 ? `<b>${esc(p)}</b>` : `<button type="button" data-crumb="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`));
  return `<nav class="code-crumbs" aria-label="경로">${segs.join('<i>/</i>')}</nav>`;
}

// ── 폴더 보기: 표(이름·크기) + 그 폴더의 README ──
async function showCodeDir(dir) {
  const node = nodeAt(dir);
  if (!node) return showCodeDir('');
  code.mode = 'dir'; code.dir = dir; code.path = null;
  if (dir) openParents(dir + '/x');
  drawCodeTree();
  document.body.classList.remove('code-tree-open');
  const rows = [];
  if (dir) rows.push(`<button type="button" class="cd-row" data-crumb="${esc(dir.split('/').slice(0, -1).join('/'))}">${CI.dir}<span>..</span><span></span></button>`);
  Object.keys(node.dirs).sort().forEach(n => rows.push(`<button type="button" class="cd-row" data-crumb="${esc(dir ? dir + '/' + n : n)}">${CI.dir}<span>${esc(n)}</span><span></span></button>`));
  node.files.slice().sort((a, b) => a.path.localeCompare(b.path)).forEach(x => rows.push(`<button type="button" class="cd-row" data-path="${esc(x.path)}">${CI.file}<span>${esc(x.path.split('/').pop())}</span><span class="muted">${fmtBytes(x.size || 0)}</span></button>`));
  const readme = node.files.find(x => /^readme\.(md|markdown)$/i.test(x.path.split('/').pop()));
  $('code-main').innerHTML = `${crumbs(dir)}<div class="code-scroll" id="code-file"><div class="code-pad">${latestBarHtml()}<div class="cd-table">${rows.join('') || '<div class="w-empty">빈 폴더예요</div>'}</div>${readme ? `<section class="code-readme"><div class="code-fhead">${CI.file}<b>${esc(readme.path.split('/').pop())}</b></div><div class="doc-body code-mdview" id="code-readme">${skeleton(5)}</div></section>` : ''}</div></div>`;
  if (readme) {
    const sha = code.sha;
    const r = await fetchCodeFile(readme.path);
    if (code.sha !== sha || code.mode !== 'dir' || code.dir !== dir || !$('code-readme')) return; // 그 사이 커밋·폴더를 바꿨음
    $('code-readme').innerHTML = r.error ? `<p class="muted">${esc(r.error)}</p>` : mdHtml(r.text);
  }
}
function fetchCodeFile(path, fresh = false) {
  return fetch(`/api/code/file?sha=${code.sha}&path=${encodeURIComponent(path)}${fresh ? '&fresh=1' : ''}`).then(r => r.json()).catch(() => ({ error: '서버에 연결하지 못했어요' }));
}

// ── 파일 보기 ──
async function showCodeFile(path, line = null, lineEnd = null, keepScroll = false, fresh = false) {
  const tree = codeTree();
  if (!tree.some(x => x.path === path)) {
    // "routes.js:10"처럼 폴더 없이 쓴 이름이면 끝이 같은 파일 하나를 찾는다
    const hits = tree.filter(x => x.path.endsWith('/' + path));
    if (hits.length !== 1) { toast(hits.length ? `${path}: 같은 이름 파일이 여러 개예요` : `${path}: 이 커밋에 없는 파일이에요`, true); return; }
    path = hits[0].path;
  }
  const top = keepScroll && $('code-file') ? $('code-file').scrollTop : 0;
  code.mode = 'file'; code.path = path; code.dir = path.split('/').slice(0, -1).join('/');
  code.mark = line ? [Number(line), Number(lineEnd || line)] : null;
  const isMd = /\.(md|markdown)$/i.test(path);
  if (isMd) code.md = code.mark ? 'code' : 'preview';
  openParents(path);
  drawCodeTree();
  document.body.classList.remove('code-tree-open');
  const info = tree.find(x => x.path === path) || {};
  $('code-main').innerHTML = `${crumbs(path)}<div class="code-scroll" id="code-file"><div class="code-pad"><div class="code-fhead"><span class="muted">${fmtBytes(info.size || 0)}</span></div><div class="code-box">${skeleton(16)}</div></div></div>`;
  const sha = code.sha;
  const r = await fetchCodeFile(path, fresh);
  if (code.sha !== sha || code.path !== path || code.mode !== 'file') return; // 그 사이 다른 커밋·파일을 눌렀음
  if (r.error) { $('code-file').innerHTML = `<div class="code-pad">${codeError('파일을 열지 못했어요', r.error, 'file')}</div>`; return; }
  code.text = r.text;
  code.lines = r.text.replace(/\n$/, '').split('\n');
  drawCodeFile(info, isMd);
  const target = code.mark && $(`cl-${code.mark[0]}`);
  if (target) target.scrollIntoView({ block: 'center' });
  else $('code-file').scrollTop = top;
}
function drawCodeFile(info, isMd) {
  const path = code.path;
  const n = code.lines.length;
  const md = isMd ? `<span class="seg" role="group" aria-label="보기"><button type="button" data-md="preview" class="${code.md === 'preview' ? 'on' : ''}">미리보기</button><button type="button" data-md="code" class="${code.md === 'code' ? 'on' : ''}">코드</button></span>` : '';
  const head = `<span class="muted">${n}줄 · ${fmtBytes(info.size || code.text.length)}</span><span class="grow"></span>${md}
    <button type="button" class="fh-btn" id="code-quote" title="채팅방에 인용" aria-label="채팅방에 인용">${ICON.reply}<span>채팅에 인용</span></button>
    <button type="button" class="fh-btn" id="code-copy" title="원문 복사" aria-label="원문 복사">${CI.copy}<span>원문 복사</span></button>
    <a class="fh-btn" id="code-gh" target="_blank" rel="noopener" href="${ghUrl(path, code.mark && code.mark[0], code.mark && code.mark[1])}" title="GitHub에서 보기" aria-label="GitHub에서 보기">${CI.out}<span>GitHub에서 보기</span></a>`;
  let body;
  if (isMd && code.md === 'preview') body = `<div class="doc-body code-mdview">${mdHtml(code.text)}</div>`;
  else {
    const lang = codeLang(path);
    const html = n > 5000 || !lang ? code.lines.map(esc) : highlight(code.text.replace(/\n$/, ''), lang);
    body = `<div class="code-src" style="--lnw:${String(n).length + 2}ch">${html.map((l, i) => {
      const k = i + 1;
      const on = code.mark && k >= code.mark[0] && k <= code.mark[1];
      return `<div class="cl${on ? ' mark' : ''}" id="cl-${k}"><button type="button" class="ln" data-ln="${k}" aria-label="${k}번째 줄 링크 복사">${k}</button><span class="lc">${l || ' '}</span></div>`;
    }).join('')}</div>`;
  }
  $('code-file').innerHTML = `<div class="code-pad"><div class="code-fhead">${head}</div><div class="code-box">${body}</div></div>`;
}

// ── 간단 문법 색 (외부 라이브러리 없이). 여러 줄 주석·문자열은 줄마다 span을 닫았다 다시 연다 ──
const KW = {
  js: 'await async break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield',
  py: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self',
  sh: 'if then else elif fi for in do done while until case esac function return local export echo exit set source',
  json: 'true false null',
};
function codeLang(p) {
  const ext = (p.split('.').pop() || '').toLowerCase();
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'].includes(ext)) return 'js';
  if (ext === 'json') return 'json';
  if (['css', 'scss'].includes(ext)) return 'css';
  if (['html', 'htm', 'xml', 'svg'].includes(ext)) return 'html';
  if (['md', 'markdown'].includes(ext)) return 'md';
  if (ext === 'py') return 'py';
  if (['sh', 'bash', 'zsh', 'command'].includes(ext)) return 'sh';
  return null;
}
function tokenize(src, lang) {
  const out = [];
  const push = (cls, t) => {
    const last = out[out.length - 1];
    if (last && last[0] === cls) last[1] += t; else out.push([cls, t]);
  };
  let m;
  if (lang === 'html') {
    const re = /(<!--[\s\S]*?(?:-->|$))|(<\/?[\w-]+)|("[^"]*"|'[^']*')|([\w:-]+)(?==)|([^<"'\w:-]+|[\s\S])/g;
    let inTag = false;
    while ((m = re.exec(src))) {
      if (m[1]) push('c', m[0]);
      else if (m[2]) { push('k', m[0]); inTag = true; }
      else if (m[3] && inTag) push('s', m[0]);
      else if (m[4] && inTag) push('f', m[0]);
      else { if (m[0].includes('>')) inTag = false; push('', m[0]); }
    }
    return out;
  }
  if (lang === 'md') {
    const re = /(```[\s\S]*?(?:```|$))|(^#{1,6} [^\n]*)|(`[^`\n]+`)|(\[[^\]\n]*\]\([^)\n]*\))|([^`#[\n]+|[\s\S])/gm;
    while ((m = re.exec(src))) push(m[1] || m[3] ? 's' : m[2] ? 'k' : m[4] ? 'f' : '', m[0]);
    return out;
  }
  const kw = new Set((KW[lang] || '').split(' '));
  const css = lang === 'css';
  const parts = [
    '(\\/\\*[\\s\\S]*?(?:\\*\\/|$))', // 1 블록 주석
    lang === 'py' || lang === 'sh' ? '(#[^\\n]*)' : lang === 'js' ? '(\\/\\/[^\\n]*)' : '(\\uFFFF)', // 2 줄 주석
    `("(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?${lang === 'js' ? '|`(?:\\\\[\\s\\S]|[^`\\\\])*`?' : ''})`, // 3 문자열
    css ? '(#[0-9a-fA-F]{3,8}\\b|-?\\d*\\.?\\d+(?:px|em|rem|%|vh|vw|ms|s|ch|fr|deg)?)' : '(\\b0x[\\da-fA-F]+\\b|\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)', // 4 숫자
    css ? '(@[\\w-]+|!important)' : '(\\uFFFF)', // 5 css @규칙
    css ? '([\\w-]+)(?=\\s*:[^:{;]*[;}\\n])' : '([A-Za-z_$][\\w$]*)', // 6 이름 (css는 속성)
    '([\\s\\S])',
  ];
  const re = new RegExp(parts.join('|'), 'g');
  while ((m = re.exec(src))) {
    if (m[1] || m[2]) push('c', m[0]);
    else if (m[3]) push(lang === 'json' && /^\s*:/.test(src.slice(re.lastIndex, re.lastIndex + 20)) ? 'f' : 's', m[0]);
    else if (m[4]) push('n', m[0]);
    else if (m[5]) push('k', m[0]);
    else if (m[6]) {
      if (css) push('f', m[0]);
      else if (kw.has(m[0])) push('k', m[0]);
      else if (lang === 'js' && /^\s*\(/.test(src.slice(re.lastIndex, re.lastIndex + 40))) push('f', m[0]);
      else push('', m[0]);
    } else push('', m[0]);
  }
  return out;
}
function highlight(src, lang) {
  const lines = [''];
  for (const [cls, text] of tokenize(src, lang)) {
    text.split('\n').forEach((piece, i) => {
      if (i) lines.push('');
      if (piece) lines[lines.length - 1] += cls ? `<span class="t${cls}">${esc(piece)}</span>` : esc(piece);
    });
  }
  return lines;
}

// ── 커밋 고르기 & 바뀐 파일 diff (브랜치 알약·커밋 띠) ──
let commitLoadSeq = 0;
function showCommits() {
  const d = code.data || {};
  const commits = d.commits || [];
  code.mode = 'commits';
  if (!code.diffSha || !commits.some(c => c.sha === code.diffSha)) {
    code.diffSha = code.sha || (commits[0] && commits[0].sha) || null;
    code.diffOpen.clear();
  }
  drawCodeTree();
  document.body.classList.remove('code-tree-open');
  $('code-main').innerHTML = `<nav class="code-crumbs"><button type="button" data-crumb="">${esc(repoName())}</button><i>/</i><b>커밋 · ${esc(d.branch || 'main')}</b></nav><div class="code-scroll" id="code-file"><div class="code-pad"><div class="cd-table code-commits">${commits.map((c, i) => `
    <button type="button" class="code-commit ${c.sha === code.diffSha ? 'on' : ''}" data-diff-sha="${c.sha}"><span class="cm">${esc(c.message)}${i === 0 ? ' <small class="muted">최신</small>' : ''}</span><small class="muted">${esc(c.author || '')} · ${esc(ago(c.at))}</small><code>${c.short}</code></button>`).join('') || '<div class="w-empty">커밋이 없어요</div>'}</div>
    <div id="code-commit-diff"></div>
    <p class="muted code-tip">줄 번호를 누르면 <code>파일:줄</code> 링크가 복사돼요(Shift로 범위). 대화창의 <code>server.js:412</code> 같은 글자를 누르면 여기로 와요.</p></div></div>`;
  if (code.diffSha) loadCommitDiff(code.diffSha);
}
async function loadCommitDiff(sha, fresh = false) {
  const box = $('code-commit-diff');
  if (!box || !sha) return;
  if (!fresh && code.commitsCache.has(sha)) return drawCommitDiff(code.commitsCache.get(sha));
  box.innerHTML = `<section class="code-diff-sec"><div class="code-fhead"><b>바뀐 파일</b></div><div class="code-box">${skeleton(6)}</div></section>`;
  const seq = ++commitLoadSeq;
  const r = await fetch(`/api/code/commit?sha=${sha}${fresh ? '&fresh=1' : ''}`).then(res => res.json()).catch(() => ({ error: '서버에 연결하지 못했어요' }));
  if (seq !== commitLoadSeq || code.mode !== 'commits' || code.diffSha !== sha) return;
  if (r.error) { $('code-commit-diff').innerHTML = codeError('바뀐 파일을 불러오지 못했어요', r.error, 'commit'); return; }
  code.commitsCache.set(sha, r);
  drawCommitDiff(r);
}
function drawCommitDiff(c) {
  const box = $('code-commit-diff');
  if (!box || !c) return;
  const files = c.files || [];
  const adds = c.stats ? c.stats.additions : files.reduce((n, f) => n + (f.additions || 0), 0);
  const dels = c.stats ? c.stats.deletions : files.reduce((n, f) => n + (f.deletions || 0), 0);
  const patchFiles = files.filter(f => f.patch);
  const allOpen = patchFiles.length > 0 && patchFiles.every(f => code.diffOpen.has(f.filename));
  const stLabel = s => ({ added: '추가', removed: '삭제', renamed: '이름 변경' }[s] || '');
  const rows = files.map(f => {
    const open = code.diffOpen.has(f.filename);
    const st = stLabel(f.status);
    return `<div class="code-diff-file">
      <button type="button" class="cdiff-row" data-diff-file="${esc(f.filename)}" aria-expanded="${open}">
        <span class="cdiff-arr">${open ? '▾' : '▸'}</span>
        <span class="cdiff-name">${esc(f.filename)}${f.previous_filename ? ` <small class="muted">← ${esc(f.previous_filename)}</small>` : ''}</span>
        ${st ? `<small class="muted">${st}</small>` : ''}
        <span class="cdiff-stat"><i class="cdiff-add">+${f.additions || 0}</i> <i class="cdiff-del">−${f.deletions || 0}</i></span>
      </button>
      ${open ? `<div class="cdiff-body">${f.patch ? `<pre class="cb-body diff">${diffLinesHtml(f.patch)}</pre>` : '<div class="w-empty">변경 내용이 너무 크거나 글자 파일이 아니어서 미리 볼 수 없어요</div>'}</div>` : ''}
    </div>`;
  }).join('');
  box.innerHTML = `<section class="code-diff-sec">
    <div class="code-fhead">
      <b>바뀐 파일 ${files.length}개</b>
      <span class="cdiff-stat"><i class="cdiff-add">+${adds}</i> <i class="cdiff-del">−${dels}</i></span>
      <code>${esc(c.short)}</code>
      <span class="grow"></span>
      ${patchFiles.length ? `<button type="button" class="fh-btn" id="code-diff-all">${allOpen ? '모두 접기' : '모두 펼치기'}</button>` : ''}
      ${c.sha !== code.sha ? `<button type="button" class="fh-btn" data-use-sha="${esc(c.sha)}">이 시점 코드 보기</button>` : ''}
    </div>
    <div class="code-box">${rows || '<div class="w-empty">바뀐 파일이 없어요</div>'}</div>
  </section>`;
}

// ── 이벤트 ──
let codeLastLine = null;
$('code-main').addEventListener('click', async e => {
  const t = e.target;
  const retry = t.closest('[data-retry]');
  if (retry) {
    if (retry.dataset.retry === 'commit') return loadCommitDiff(code.diffSha, true);
    return retry.dataset.retry === 'load' ? loadCode(true) : showCodeFile(code.path, null, null, false, true);
  }
  if (t.closest('[data-commits]')) return showCommits();
  const c = t.closest('[data-diff-sha]');
  if (c) {
    code.diffSha = c.dataset.diffSha;
    code.diffOpen.clear();
    $('code-main').querySelectorAll('.code-commit').forEach(el => el.classList.toggle('on', el.dataset.diffSha === code.diffSha));
    const p = loadCommitDiff(code.diffSha);
    const diffBox = $('code-commit-diff');
    if (diffBox) diffBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return p;
  }
  const use = t.closest('[data-use-sha]');
  if (use) { code.sha = use.dataset.useSha; return loadCode(); }
  const df = t.closest('[data-diff-file]');
  if (df) {
    const name = df.dataset.diffFile;
    if (code.diffOpen.has(name)) code.diffOpen.delete(name); else code.diffOpen.add(name);
    return drawCommitDiff(code.commitsCache.get(code.diffSha));
  }
  if (t.closest('#code-diff-all')) {
    const cur = code.commitsCache.get(code.diffSha);
    if (!cur) return;
    const patchFiles = (cur.files || []).filter(f => f.patch);
    const allOpen = patchFiles.length > 0 && patchFiles.every(f => code.diffOpen.has(f.filename));
    if (allOpen) code.diffOpen.clear(); else patchFiles.forEach(f => code.diffOpen.add(f.filename));
    return drawCommitDiff(cur);
  }
  const cr = t.closest('[data-crumb]');
  if (cr) return showCodeDir(cr.dataset.crumb);
  const fp = t.closest('[data-path]');
  if (fp) return showCodeFile(fp.dataset.path);
  const md = t.closest('[data-md]');
  if (md) { code.md = md.dataset.md; return drawCodeFile(codeTree().find(x => x.path === code.path) || {}, true); }
  if (t.closest('#code-quote')) { quoteCodeToChat(); return; }
  if (t.closest('#code-copy')) { try { await navigator.clipboard.writeText(code.text); toast('원문을 복사했어요'); } catch (_) { toast('복사하지 못했어요', true); } return; }
  const ln = t.closest('[data-ln]');
  if (!ln) return;
  // 줄 번호 누르면 "파일:줄" 복사 (Shift로 범위)
  const n = Number(ln.dataset.ln);
  const range = e.shiftKey && codeLastLine ? [Math.min(codeLastLine, n), Math.max(codeLastLine, n)] : [n, n];
  codeLastLine = n;
  code.mark = range;
  document.querySelectorAll('#code-file .cl.mark').forEach(el => el.classList.remove('mark'));
  for (let i = range[0]; i <= range[1]; i++) { const el = $(`cl-${i}`); if (el) el.classList.add('mark'); }
  const ref = `${code.path}:${range[0]}${range[1] > range[0] ? '-' + range[1] : ''}`;
  if ($('code-gh')) $('code-gh').href = ghUrl(code.path, range[0], range[1]);
  try { await navigator.clipboard.writeText(ref); toast(`${ref} 복사했어요`); } catch (_) { toast(ref); }
});
function quoteCodeToChat(customPath) {
  const p = customPath || code.path;
  if (!p) return;
  let snippet = `\`${p}\``;
  if (!customPath && code.mark && code.lines.length) {
    const [a, b] = code.mark;
    const end = Math.min(b, a + 24);
    const ref = `${p}:${a}${end > a ? '-' + end : ''}`;
    const lang = codeLang(p) || '';
    const body = code.lines.slice(a - 1, end).join('\n');
    snippet = `\`${ref}\`\n\`\`\`${lang}\n${body}\n\`\`\``;
  }
  const targetRoom = ROOM || (roomsList[0] && roomsList[0].id) || 'general';
  switchRoom(targetRoom);
  const inp = $('input');
  if (inp) {
    inp.value = inp.value ? `${inp.value.trimEnd()}\n${snippet}\n` : `${snippet}\n`;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
  }
  toast('채팅 입력창에 코드를 인용했어요');
}
$('code-tree').addEventListener('click', e => {
  const d = e.target.closest('[data-dir]');
  if (d) {
    const k = d.dataset.dir;
    if (code.open.has(k) && code.mode === 'dir' && code.dir === k) { code.open.delete(k); return drawCodeTree(); }
    code.open.add(k);
    return showCodeDir(k);
  }
  const f = e.target.closest('[data-path]');
  if (f) showCodeFile(f.dataset.path);
});
$('code-filter').addEventListener('input', e => { code.filter = e.target.value; drawCodeTree(); });
$('code-filter').addEventListener('keydown', e => {
  if (e.key === 'Enter') { const first = $('code-tree').querySelector('[data-path]'); if (first) showCodeFile(first.dataset.path); }
  if (e.key === 'Escape') { e.stopPropagation(); e.target.value = ''; code.filter = ''; drawCodeTree(); e.target.blur(); }
});
$('code-branch').addEventListener('click', showCommits);
$('code-latest').addEventListener('click', showCommits);
$('code-fresh').addEventListener('click', () => { code.sha = null; loadCode(true); });
$('code-rooms-toggle').addEventListener('click', () => setRooms(true));
$('code-tree-toggle').addEventListener('click', () => document.body.classList.toggle('code-tree-open'));
$('code-row').addEventListener('click', () => openCode());
$('rail-code').addEventListener('click', () => openCode());
window.addEventListener('keydown', e => {
  if (!codeOn || !$('modal').hidden) return;
  const a = document.activeElement;
  const typing = a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
  if (e.key === 'Escape' && !typing && document.body.classList.contains('code-tree-open')) document.body.classList.remove('code-tree-open');
  if (e.key === 't' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); document.body.classList.add('code-tree-open'); $('code-filter').focus(); }
});
// 저장소·브랜치·읽기 전용 토큰 (맥에서만). 토큰은 다시 보여 주지 않는다
$('code-settings').addEventListener('click', () => {
  const d = code.data || {};
  openModal(`<h4>코드 저장소</h4>
    <label class="field"><span>저장소 (owner/repo)</span><input id="cs-repo" value="${esc(d.repo || '')}" placeholder="Kisesesky/seenitt"></label>
    <label class="field"><span>브랜치</span><input id="cs-branch" value="${esc(d.branch || 'main')}"></label>
    <label class="field"><span>읽기 전용 토큰 ${d.hasToken ? '<b class="muted">· 저장돼 있어요</b>' : '<span class="muted">· 공개 저장소면 비워 두세요</span>'}</span><input id="cs-token" type="password" autocomplete="off" placeholder="${d.hasToken ? '바꾸려면 새 토큰 입력' : 'github_pat_… (선택)'}"></label>
    ${d.hasToken ? '<label class="check"><input type="checkbox" id="cs-clear"> 저장된 토큰 지우기</label>' : ''}
    <div class="modal-actions"><button type="button" class="ghost" data-modal="cancel">취소</button><button type="button" class="primary" id="cs-save">저장</button></div>`);
  $('cs-save').addEventListener('click', async () => {
    const res = await postJson('/api/code/settings', { repo: $('cs-repo').value, branch: $('cs-branch').value, token: $('cs-token').value, clearToken: !!($('cs-clear') && $('cs-clear').checked) });
    if (res.error) return toast(res.error, true);
    closeModal(); toast('저장소 설정을 바꿨어요');
    code.sha = null; code.path = null; code.dir = ''; code.data = null; loadCode(true);
  });
});

// GitHub 원문 고정 링크 (커밋 SHA 기준). 마크다운은 ?plain=1 이어야 줄로 감
function ghUrl(path, a, b) {
  const repo = (code.data && code.data.repo) || '';
  const plain = /\.(md|markdown)$/i.test(path) && a ? '?plain=1' : '';
  return `https://github.com/${repo}/blob/${code.sha}/${path.split('/').map(encodeURIComponent).join('/')}${plain}${a ? `#L${a}${b && b > a ? `-L${b}` : ''}` : ''}`;
}
if (location.hash === '#code') openCode();
