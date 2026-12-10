// 제미나이 — 내 맥에 로그인된 Antigravity CLI(agy)를 실행해서 답을 받는다. (구글 계정, API 키 없음)
// agy -p "..." --output-format json → { conversation_id, status, response, error }
//
// agy는 터미널이 아닌 곳에서 실행하면 출력이 비는 경우가 있다고 알려져 있다.
// 그래서 먼저 그냥 실행해 보고, 출력이 비면 가짜 터미널(파이썬 pty) 안에서 한 번 더 실행한다.
// 처음부터 가짜 터미널로 실행하려면 AGY_USE_PTY=1, 절대 쓰지 않으려면 AGY_USE_PTY=0.

const { findBin, runCli, jsonLines, shortError, capArg } = require('../lib/cli');
const { persona } = require('./persona');

const NAME = '안티그래비티'; // 맥의 안티그래비티(agy) — 코드 작성·파일 작업까지 하는 에이전트. 제미나이는 친구 초대로 따로 들어온다
const bin = () => findBin('AGY_BIN', 'agy', ['~/.antigravity/bin/agy', '~/.antigravity/antigravity/bin/agy']);

// 가짜 터미널 사용 순서
function ptyPlan() {
  if (process.env.AGY_USE_PTY === '1') return [true];
  if (process.env.AGY_USE_PTY === '0') return [false];
  return [false, true];
}

function parse(stdout) {
  return jsonLines(stdout).find(d => 'response' in d || 'status' in d || 'conversation_id' in d) || null;
}

async function runOnce({ prompt, sessionId, cwd }) {
  const message = sessionId ? prompt : `${persona(NAME)}\n\n${prompt}`;
  // agy가 표준입력으로 프롬프트를 받는지 확인되지 않아 인자로 넘기되, 길이 상한을 둔다 (긴 방에서 E2BIG 방지)
  const args = ['-p', capArg(message), '--output-format', 'json'];
  if (sessionId) args.push('--conversation', sessionId);

  let last = null;
  for (const pty of ptyPlan()) {
    const result = await runCli({ bin: bin(), args, cwd, pty, label: NAME });
    const data = parse(result.stdout);
    last = { ...result, data };
    if (data) break; // JSON이 나왔으면 성공이든 실패든 더 시도하지 않는다
  }

  const { code, stdout, stderr, data } = last;
  if (data && (data.status === 'SUCCESS' || data.status === undefined) && typeof data.response === 'string') {
    const u = data.usage || {};
    return {
      text: data.response.trim(),
      sessionId: data.conversation_id || sessionId,
      usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 },
    };
  }
  const empty = !stdout.trim() && !stderr.trim();
  const e = new Error(shortError(
    data && data.error && (data.error.message || data.error),
    data && data.status ? `상태: ${data.status}` : '',
    stderr,
    empty ? '제미나이가 아무것도 출력하지 않았어요. 터미널에서 agy를 한 번 실행해 로그인했는지 확인해 주세요.' : stdout,
    `종료 코드 ${code}`
  ));
  e.sessionProblem = /conversation|not found|resume/i.test(e.message);
  throw e;
}

async function run(opts) {
  try {
    return await runOnce(opts);
  } catch (err) {
    if (opts.sessionId && err.sessionProblem) return runOnce({ ...opts, sessionId: null });
    throw err;
  }
}

// 버전 확인은 가짜 터미널 없이 한다 (설치 여부만 보면 되므로).
async function check() {
  const { code, stdout, stderr } = await runCli({ bin: bin(), args: ['--version'], timeoutMs: 20000, label: NAME });
  if (code !== 0) throw new Error(shortError(stderr, stdout));
  return stdout.trim().split('\n').pop() || '설치됨';
}

module.exports = { id: 'gemini', name: NAME, aliases: ['안티그래비티', '안티', 'antigravity', 'Antigravity', 'agy'], color: 4, run, check };
