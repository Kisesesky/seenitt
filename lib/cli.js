// AI 프로그램(CLI)을 찾고 실행하는 공용 도우미.

const { spawn } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');

// 작업 현황에서 '그만하기'를 누르면 그 작업이 띄운 프로그램을 끈다.
// track(key, fn) 안에서 실행된 runCli는 key로 묶여서, stop(key)로 한꺼번에 멈출 수 있다.
const tracker = new AsyncLocalStorage();
const jobs = new Map(); // key -> { stopped, children:Set }
function track(key, fn) {
  const job = { stopped: false, children: new Set() };
  jobs.set(key, job);
  return tracker.run(job, fn).finally(() => { if (jobs.get(key) === job) jobs.delete(key); });
}
function stop(key) {
  const job = jobs.get(key);
  if (!job) return false;
  job.stopped = true;
  for (const c of job.children) killTree(c);
  return true;
}
// 프로그램이 띄운 하위 프로그램까지 같이 끈다 (자기 프로세스 그룹으로 띄웠으므로 -pid).
function killTree(child) {
  try { process.kill(-child.pid, 'SIGTERM'); } catch (_) { try { child.kill('SIGTERM'); } catch (__) {} }
}

function stoppedError() {
  const e = new Error('작업을 멈췄어요.');
  e.stopped = true;
  return e;
}
const fs = require('fs');
const os = require('os');
const path = require('path');

// 프로그램 위치 찾기. 환경변수(예: CLAUDE_BIN)로 직접 지정할 수도 있다.
function findBin(envName, name, extraPaths = []) {
  if (process.env[envName]) return process.env[envName];
  const home = os.homedir();
  const candidates = [
    ...extraPaths.map(p => p.replace(/^~/, home)),
    path.join(home, '.local/bin', name),
    path.join(home, '.npm-global/bin', name),
    path.join('/opt/homebrew/bin', name),
    path.join('/usr/local/bin', name),
  ];
  const found = candidates.find(p => fs.existsSync(p));
  if (found) return found;
  // PATH 에서 찾기
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, name);
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

// 가짜 터미널(pty) 안에서 프로그램을 실행하는 파이썬 한 줄.
// 맥의 `script` 명령은 입력이 터미널이 아니면 실패해서 파이썬 pty 모듈을 쓴다.
const PTY_WRAPPER = 'import pty,sys,os; s=pty.spawn(sys.argv[1:]); sys.exit(os.waitstatus_to_exitcode(s) if hasattr(os,"waitstatus_to_exitcode") else s>>8)';

// 프로그램을 실행하고 출력을 모은다.
// pty: true 면 가짜 터미널 안에서 실행한다 (터미널이 아니면 출력이 비는 프로그램용).
function runCli({ bin, args, cwd, input = '', timeoutMs = 5 * 60 * 1000, pty = false, label = 'AI' }) {
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new Error(`${label} 프로그램을 찾지 못했어요. README의 "연결이 안 될 때"를 봐 주세요.`));
    const job = tracker.getStore();
    if (job && job.stopped) return reject(stoppedError()); // 멈춘 뒤 다시 시도(pty 등)하지 않게

    const cmd = pty ? (process.env.PYTHON_BIN || 'python3') : bin;
    const fullArgs = pty ? ['-c', PTY_WRAPPER, bin, ...args] : args;

    const child = spawn(cmd, fullArgs, { cwd, env: process.env, detached: process.platform !== 'win32' });
    if (job) job.children.add(child);
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      killTree(child);
      reject(new Error(`${label}가 ${Math.round(timeoutMs / 60000)}분 안에 답하지 않았어요.`));
    }, timeoutMs);

    child.stdout.on('data', d => (stdout += d));
    child.stderr.on('data', d => (stderr += d));
    child.on('error', e => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(e.code === 'ENOENT'
        ? new Error(`${label} 프로그램을 실행할 수 없어요 (${bin}).`)
        : e);
    });
    child.on('close', code => {
      if (job) job.children.delete(child);
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (job && job.stopped) return reject(stoppedError());
      resolve({ code, stdout: stdout.replace(/\r/g, ''), stderr: stderr.replace(/\r/g, '') });
    });

    // 프로그램이 입력을 읽기 전에 끝나도 서버가 죽지 않게 한다.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// 출력에서 JSON 줄들을 골라낸다.
function jsonLines(text) {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('{'))
    .map(l => { try { return JSON.parse(l); } catch (_) { return null; } })
    .filter(Boolean);
}

function shortError(...parts) {
  const msg = parts.map(p => (p || '').toString().trim()).find(Boolean) || '알 수 없는 오류';
  return msg.slice(0, 500);
}

module.exports = { findBin, runCli, jsonLines, shortError, track, stop };
