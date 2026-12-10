// '코드' 탭 API (/api/code, /api/code/file, /api/code/commit, /api/code/settings)
// GitHub 저장소 읽기(push한 코드만). 토큰은 절대 응답에 넣지 않는다.

const { sendJson, readBody } = require('./http-util');

module.exports = function createCodeApi({ access, codeConfig, github, store }) {
  return async function handleCodeApi(req, res, url) {
    if (url.pathname === '/api/code' && req.method === 'GET') {
      const cfg = codeConfig();
      const base = { repo: cfg.repo, branch: cfg.branch, hasToken: !!cfg.token, canEdit: access.isLocal(req) };
      try {
        const commits = await github.commits(url.searchParams.get('fresh') === '1');
        const sha = commits.some(c => c.sha === url.searchParams.get('sha')) ? url.searchParams.get('sha') : (commits[0] || {}).sha;
        const tree = sha ? await github.tree(sha, url.searchParams.get('fresh') === '1') : [];
        sendJson(res, 200, { ...base, commits, sha, tree, truncated: !!tree.truncated, rate: github.rate() });
      } catch (err) {
        sendJson(res, 200, { ...base, error: err.message, commits: [], tree: [] });
      }
      return true;
    }

    if (url.pathname === '/api/code/file' && req.method === 'GET') {
      const sha = url.searchParams.get('sha') || '';
      const p = url.searchParams.get('path') || '';
      if (!/^[0-9a-f]{40}$/.test(sha) || !p || p.includes('..')) {
        sendJson(res, 400, { error: '잘못된 파일 주소예요' });
        return true;
      }
      try {
        sendJson(res, 200, { path: p, sha, text: await github.file(sha, p, url.searchParams.get('fresh') === '1') });
      } catch (err) {
        sendJson(res, err.status === 404 ? 404 : 502, { error: err.message });
      }
      return true;
    }

    if (url.pathname === '/api/code/commit' && req.method === 'GET') {
      const sha = url.searchParams.get('sha') || '';
      if (!/^[0-9a-f]{40}$/.test(sha)) {
        sendJson(res, 400, { error: '잘못된 커밋 주소예요' });
        return true;
      }
      try {
        sendJson(res, 200, await github.commit(sha, url.searchParams.get('fresh') === '1'));
      } catch (err) {
        sendJson(res, err.status === 404 ? 404 : 502, { error: err.message });
      }
      return true;
    }

    // POST /api/code/settings { repo, branch, token?, clearToken? } — 저장소·브랜치·읽기 전용 토큰 (맥에서만)
    if (url.pathname === '/api/code/settings' && req.method === 'POST') {
      if (!access.isLocal(req)) {
        sendJson(res, 403, { error: '맥에서만 바꿀 수 있어요' });
        return true;
      }
      const body = await readBody(req);
      const cur = codeConfig();
      const repo = String(body.repo || cur.repo).trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
        sendJson(res, 400, { error: '저장소는 owner/repo 형식으로 적어 주세요' });
        return true;
      }
      const branch = String(body.branch || cur.branch || 'main').trim().slice(0, 100);
      const token = body.clearToken ? '' : (typeof body.token === 'string' && body.token.trim() ? body.token.trim() : cur.token || '');
      store.setSettings({ code: { repo, branch, token } });
      github.reset();
      sendJson(res, 200, { repo, branch, hasToken: !!token });
      return true;
    }

    return false;
  };
};
