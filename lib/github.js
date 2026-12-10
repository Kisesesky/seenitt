// '코드' 탭: GitHub 저장소(push한 코드)를 서버가 대신 읽어 온다. 로컬 파일은 열지 않는다.
// 토큰은 설정(data)에만 두고 화면·AI·로그로 내보내지 않는다. 커밋 SHA 기준으로 캐시해서 호출을 아낀다.
const https = require('https');

const API = process.env.GITHUB_API || 'https://api.github.com';
const HEAD_TTL = 60 * 1000; // 최신 커밋은 1분마다만 다시 확인
const MAX_FILE = 1024 * 1024; // 1MB 넘는 파일은 보여 주지 않음

function createGithub({ getConfig }) {
  let head = { key: '', at: 0, commits: null };
  const trees = new Map(); // sha → [{ path, size }]
  const files = new Map(); // sha:path → text
  const commitDetails = new Map(); // sha → { sha, short, message, author, at, stats, files }
  let rate = null;
  let blockedUntil = 0; // 403/429 뒤에는 Retry-After·reset까지(최소 1분) 다시 부르지 않는다
  let backoff = 60 * 1000;
  let lastForce = 0; // [다시 시도]는 쉬는 중에도 한 번 GitHub에 물어본다 (10초에 한 번까지)
  const etags = new Map(); // 경로 → { etag, data } (If-None-Match → 304면 그대로)

  function get(pathname, { raw = false, etag = false, force = false } = {}) {
    const { token } = getConfig();
    const forced = force && Date.now() - lastForce > 10000;
    if (forced) lastForce = Date.now();
    if (Date.now() < blockedUntil && !forced) {
      const left = Math.ceil((blockedUntil - Date.now()) / 60000);
      return Promise.reject(Object.assign(new Error(`GitHub 호출 한도에 걸려 ${left}분 쉬는 중이에요. 설정에서 읽기 전용 토큰을 넣으면 한도가 늘어요`), { status: 429 }));
    }
    const url = new URL(API + pathname);
    const headers = {
      'User-Agent': 'SeenIt',
      Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const cached = etag && etags.get(pathname);
    if (cached) headers['If-None-Match'] = cached.etag;
    return new Promise((resolve, reject) => {
      const req = https.get(url, { headers, timeout: 15000 }, res => {
        const chunks = [];
        let size = 0;
        res.on('data', c => { size += c.length; if (size <= MAX_FILE * 8) chunks.push(c); });
        res.on('end', () => {
          rate = { left: Number(res.headers['x-ratelimit-remaining']), reset: Number(res.headers['x-ratelimit-reset']) * 1000 };
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode === 304 && cached) return resolve(cached.data);
          if ((res.statusCode === 403 || res.statusCode === 429) && (res.headers['retry-after'] || rate.left === 0)) {
            const wait = res.headers['retry-after'] ? Number(res.headers['retry-after']) * 1000 : Math.max(0, rate.reset - Date.now());
            blockedUntil = Date.now() + Math.max(wait, backoff);
            backoff = Math.min(backoff * 2, 60 * 60 * 1000);
          }
          if (res.statusCode >= 400) {
            const err = new Error(res.statusCode === 404 ? '저장소나 파일을 찾지 못했어요 (비공개 저장소면 설정에서 읽기 전용 토큰을 넣어 주세요)'
              : res.statusCode === 403 || res.statusCode === 429 ? 'GitHub 호출 한도에 걸렸어요. 잠시 뒤에 다시 열거나 설정에서 읽기 전용 토큰을 넣어 주세요'
              : res.statusCode === 401 ? '토큰이 맞지 않아요. 설정에서 다시 넣어 주세요' : `GitHub 오류 (${res.statusCode})`);
            err.status = res.statusCode;
            return reject(err);
          }
          backoff = 60 * 1000;
          if (raw) return resolve(body);
          let data;
          try { data = JSON.parse(body); } catch (e) { return reject(new Error('GitHub 응답을 읽지 못했어요')); }
          if (etag && res.headers.etag) etags.set(pathname, { etag: res.headers.etag, data });
          resolve(data);
        });
      });
      req.on('timeout', () => req.destroy(new Error('GitHub 응답이 늦어요')));
      req.on('error', reject);
    });
  }
  const repoPath = () => {
    const { repo } = getConfig();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error('설정에서 저장소를 owner/repo 형식으로 적어 주세요');
    return `/repos/${repo}`;
  };

  // 최근 커밋 (1분 캐시). [0]이 지금 보여 줄 SHA
  async function commits(force = false) {
    const { repo, branch } = getConfig();
    const key = `${repo}@${branch}`;
    if (!force && head.key === key && head.commits && Date.now() - head.at < HEAD_TTL) return head.commits;
    let list;
    try { list = await get(`${repoPath()}/commits?sha=${encodeURIComponent(branch || 'main')}&per_page=15`, { etag: true, force }); } catch (err) {
      if (!force && head.key === key && head.commits) return head.commits; // 한도에 걸렸으면 마지막으로 받은 목록
      throw err;
    }
    head = {
      key, at: Date.now(),
      commits: list.map(c => ({ sha: c.sha, short: c.sha.slice(0, 7), message: (c.commit.message || '').split('\n')[0].slice(0, 120), author: c.commit.author && c.commit.author.name, at: c.commit.author && c.commit.author.date })),
    };
    return head.commits;
  }
  async function commit(sha, force = false) {
    if (!force && commitDetails.has(sha)) return commitDetails.get(sha);
    const c = await get(`${repoPath()}/commits/${sha}`, { force });
    const data = {
      sha: c.sha || sha,
      short: (c.sha || sha).slice(0, 7),
      message: ((c.commit && c.commit.message) || '').slice(0, 1000),
      author: c.commit && c.commit.author && c.commit.author.name,
      at: c.commit && c.commit.author && c.commit.author.date,
      stats: c.stats ? { total: c.stats.total || 0, additions: c.stats.additions || 0, deletions: c.stats.deletions || 0 } : null,
      files: (c.files || []).map(f => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions || 0,
        deletions: f.deletions || 0,
        patch: typeof f.patch === 'string' ? f.patch : null,
        previous_filename: f.previous_filename || null,
      })),
    };
    if (commitDetails.size > 30) commitDetails.delete(commitDetails.keys().next().value);
    commitDetails.set(sha, data);
    return data;
  }
  async function tree(sha, force = false) {
    if (trees.has(sha)) return trees.get(sha);
    const t = await get(`${repoPath()}/git/trees/${sha}?recursive=1`, { force });
    const list = (t.tree || []).filter(x => x.type === 'blob').map(x => ({ path: x.path, size: x.size || 0 }));
    list.truncated = !!t.truncated; // 파일이 너무 많으면 GitHub가 일부만 줌
    if (trees.size > 10) trees.delete(trees.keys().next().value);
    trees.set(sha, list);
    return list;
  }
  async function file(sha, p, force = false) {
    const key = `${sha}:${p}`;
    if (files.has(key)) return files.get(key);
    const info = (await tree(sha, force)).find(x => x.path === p);
    if (!info) throw Object.assign(new Error('그 커밋에 없는 파일이에요'), { status: 404 });
    if (info.size > MAX_FILE) throw Object.assign(new Error('1MB 넘는 파일은 여기서 열지 않아요. GitHub에서 보기로 열어 주세요'), { big: true });
    const text = await get(`${repoPath()}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`, { raw: true, force });
    if (/\u0000/.test(text.slice(0, 2000))) throw new Error('글자가 아닌 파일(이미지 등)이라 열지 않아요');
    if (files.size > 200) files.delete(files.keys().next().value);
    files.set(key, text);
    return text;
  }
  function reset() { head = { key: '', at: 0, commits: null }; trees.clear(); files.clear(); commitDetails.clear(); }
  return { commits, commit, tree, file, reset, rate: () => rate };
}

module.exports = { createGithub };
