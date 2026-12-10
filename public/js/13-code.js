// ── '코드' 탭: GitHub 저장소(push한 코드)를 방 안에서 본다. 읽기 전용 ──
// 서버가 GitHub를 대신 부르고(토큰은 서버에만), 커밋 SHA 기준으로 캐시한다.
const code = { data: null, sha: null, path: null, lines: null, open: new Set(), filter: '', mark: null };

async function openCode(path = null, line = null, lineEnd = null) {
  setRooms(false);
  $('code-view').hidden = false;
  document.body.classList.add('code-open');
  if (!code.data) await loadCode();
  if (path) await showCodeFile(path, line, lineEnd);
  else if (!code.path) drawCodeTree();
}
function closeCode() {
  $('code-view').hidden = true;
  document.body.classList.remove('code-open', 'code-tree-open');
}
async function loadCode(fresh = false) {
  $('code-tree').innerHTML = '<div class="w-empty">불러오는 중…</div>';
  const q = new URLSearchParams();
  if (code.sha && !fresh) q.set('sha', code.sha);
  if (fresh) q.set('fresh', '1');
  const d = await (await fetch(`/api/code?${q}`)).json().catch(() => ({ error: '서버에 연결하지 못했어요', commits: [], tree: [] }));
  code.data = d;
  code.sha = d.sha || null;
  $('code-repo').textContent = d.repo ? `${d.repo} · ${d.branch}` : '';
  $('code-settings').hidden = !d.canEdit;
  $('code-commit').innerHTML = (d.commits || []).map((c, i) => `<option value="${c.sha}" ${c.sha === d.sha ? 'selected' : ''}>${c.short} · ${esc(c.message)}${i === 0 ? ' (최신)' : ''}</option>`).join('');
  $('code-commit').hidden = !(d.commits || []).length;
  if (d.error) {
    $('code-tree').innerHTML = '';
    $('code-path').textContent = '';
    $('code-file').innerHTML = `<div class="code-empty"><b>코드를 불러오지 못했어요</b><p class="muted">${esc(d.error)}</p></div>`;
    return;
  }
  drawCodeTree();
  if (d.truncated) $('code-tree').insertAdjacentHTML('afterbegin', '<div class="w-empty">파일이 많아 GitHub가 일부만 보내 줬어요</div>');
  if (code.path) await showCodeFile(code.path, null, null, true);
  else drawCodeHome();
}
function drawCodeHome() {
  const d = code.data;
  $('code-path').textContent = '';
  $('code-file').innerHTML = `<div class="code-home"><h3>최근 커밋</h3>${(d.commits || []).slice(0, 10).map(c => `
    <button type="button" class="code-commit ${c.sha === code.sha ? 'on' : ''}" data-sha="${c.sha}"><code>${c.short}</code><span>${esc(c.message)}</span><small class="muted">${esc(c.author || '')} · ${esc(ago(c.at))}</small></button>`).join('')}
    <p class="muted" style="font-size:12px">왼쪽에서 파일을 고르세요. 줄 번호를 누르면 <code>파일:줄</code> 링크가 복사돼요. 대화창의 <code>server.js:412</code> 같은 글자를 누르면 여기로 와요.</p></div>`;
}
// 파일 목록 → 폴더 트리 (폴더 먼저, 이름순)
function drawCodeTree() {
  const files = (code.data && code.data.tree) || [];
  const f = code.filter.trim().toLowerCase();
  if (f) {
    const hits = files.filter(x => x.path.toLowerCase().includes(f)).slice(0, 200);
    $('code-tree').innerHTML = hits.map(x => `<button type="button" class="ct-file ${x.path === code.path ? 'on' : ''}" data-path="${esc(x.path)}" title="${esc(x.path)}">${esc(x.path)}</button>`).join('') || '<div class="w-empty">없어요</div>';
    return;
  }
  const root = { dirs: {}, files: [] };
  for (const x of files) {
    const parts = x.path.split('/');
    let node = root;
    for (const p of parts.slice(0, -1)) node = node.dirs[p] = node.dirs[p] || { dirs: {}, files: [] };
    node.files.push(x.path);
  }
  const draw = (node, prefix, depth) => Object.keys(node.dirs).sort().map(name => {
    const full = prefix + name;
    const open = code.open.has(full);
    return `<button type="button" class="ct-dir ${open ? 'open' : ''}" data-dir="${esc(full)}" style="--d:${depth}"><i></i>${esc(name)}</button>${open ? draw(node.dirs[name], full + '/', depth + 1) : ''}`;
  }).join('') + node.files.sort().map(p => `<button type="button" class="ct-file ${p === code.path ? 'on' : ''}" data-path="${esc(p)}" style="--d:${depth}">${esc(p.split('/').pop())}</button>`).join('');
  $('code-tree').innerHTML = draw(root, '', 0) || '<div class="w-empty">파일이 없어요</div>';
}
async function showCodeFile(path, line = null, lineEnd = null, keepScroll = false) {
  const tree = (code.data && code.data.tree) || [];
  if (!tree.some(x => x.path === path)) {
    // "routes.js:10"처럼 폴더 없이 쓴 이름이면 끝이 같은 파일 하나를 찾는다
    const hits = tree.filter(x => x.path === path || x.path.endsWith('/' + path));
    if (hits.length !== 1) { toast(hits.length ? `${path}: 같은 이름 파일이 여러 개예요` : `${path}: 이 커밋에 없는 파일이에요`, true); return; }
    path = hits[0].path;
  }
  code.path = path;
  path.split('/').slice(0, -1).forEach((_, i, a) => code.open.add(a.slice(0, i + 1).join('/')));
  drawCodeTree();
  document.body.classList.remove('code-tree-open');
  $('code-path').innerHTML = `<b>${esc(path)}</b> <span class="muted">· ${esc((code.sha || '').slice(0, 7))}</span><a class="gh-link" id="code-gh" target="_blank" rel="noopener" href="${ghUrl(path, line, lineEnd)}">GitHub에서 보기</a>`;
  const scroller = $('code-file');
  const top = keepScroll ? scroller.scrollTop : 0;
  scroller.innerHTML = '<div class="w-empty">불러오는 중…</div>';
  const r = await (await fetch(`/api/code/file?sha=${code.sha}&path=${encodeURIComponent(path)}`)).json().catch(() => ({ error: '서버에 연결하지 못했어요' }));
  if (code.path !== path) return; // 그 사이 다른 파일을 눌렀음
  if (r.error) { scroller.innerHTML = `<div class="code-empty"><b>열지 못했어요</b><p class="muted">${esc(r.error)}</p></div>`; return; }
  code.lines = r.text.replace(/\n$/, '').split('\n');
  code.mark = line ? [Number(line), Number(lineEnd || line)] : null;
  if (code.mark) $('code-gh').href = ghUrl(path, code.mark[0], code.mark[1]);
  scroller.innerHTML = `<div class="code-lines">${code.lines.map((l, i) => {
    const n = i + 1;
    const on = code.mark && n >= code.mark[0] && n <= code.mark[1];
    return `<div class="cl${on ? ' mark' : ''}" id="cl-${n}"><button type="button" class="ln" data-ln="${n}" aria-label="${n}번째 줄 링크 복사">${n}</button><span>${esc(l) || ' '}</span></div>`;
  }).join('')}</div>`;
  const target = code.mark && $(`cl-${code.mark[0]}`);
  if (target) target.scrollIntoView({ block: 'center' });
  else scroller.scrollTop = top;
}
// 줄 번호 누르면 "파일:줄" 복사 (Shift로 범위)
let codeLastLine = null;
$('code-file').addEventListener('click', async e => {
  const c = e.target.closest('.code-commit');
  if (c) { code.sha = c.dataset.sha; code.path = null; return loadCode(); }
  const ln = e.target.closest('[data-ln]');
  if (!ln) return;
  const n = Number(ln.dataset.ln);
  const range = e.shiftKey && codeLastLine ? [Math.min(codeLastLine, n), Math.max(codeLastLine, n)] : [n, n];
  codeLastLine = n;
  document.querySelectorAll('#code-file .cl.mark').forEach(el => el.classList.remove('mark'));
  for (let i = range[0]; i <= range[1]; i++) { const el = $(`cl-${i}`); if (el) el.classList.add('mark'); }
  const ref = `${code.path}:${range[0]}${range[1] > range[0] ? '-' + range[1] : ''}`;
  if ($('code-gh')) $('code-gh').href = ghUrl(code.path, range[0], range[1]);
  try { await navigator.clipboard.writeText(ref); toast(`${ref} 복사했어요`); } catch (_) { toast(ref); }
});
$('code-tree').addEventListener('click', e => {
  const d = e.target.closest('[data-dir]');
  if (d) { const k = d.dataset.dir; if (code.open.has(k)) code.open.delete(k); else code.open.add(k); return drawCodeTree(); }
  const f = e.target.closest('[data-path]');
  if (f) showCodeFile(f.dataset.path);
});
$('code-filter').addEventListener('input', e => { code.filter = e.target.value; drawCodeTree(); });
$('code-commit').addEventListener('change', e => { code.sha = e.target.value; loadCode(); });
$('code-fresh').addEventListener('click', () => { code.sha = null; loadCode(true); });
$('code-close').addEventListener('click', closeCode);
$('code-tree-toggle').addEventListener('click', () => document.body.classList.toggle('code-tree-open'));
$('code-row').addEventListener('click', () => openCode());
$('rail-code').addEventListener('click', () => openCode());
window.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('code-view').hidden && $('modal').hidden) closeCode(); });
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
    code.sha = null; code.path = null; code.data = null; loadCode(true);
  });
});

// GitHub 원문 고정 링크 (커밋 SHA 기준). 마크다운은 ?plain=1 이어야 줄로 감
function ghUrl(path, a, b) {
  const repo = (code.data && code.data.repo) || '';
  const plain = /\.(md|markdown)$/i.test(path) && a ? '?plain=1' : '';
  return `https://github.com/${repo}/blob/${code.sha}/${path.split('/').map(encodeURIComponent).join('/')}${plain}${a ? `#L${a}${b && b > a ? `-L${b}` : ''}` : ''}`;
}
