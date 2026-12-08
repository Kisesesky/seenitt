// 클로드 — 내 맥에 로그인된 Claude Code를 실행해서 답을 받는다. (API 키 없음)

const { findBin, runCli, jsonLines, shortError } = require('../lib/cli');
const { persona } = require('./persona');
const limits = require('../lib/limits');

const NAME = '클로드';
const bin = () => findBin('CLAUDE_BIN', 'claude', ['~/.claude/local/claude']);

async function runOnce({ prompt, sessionId, cwd }) {
  // stream-json: 답과 함께 'rate_limit_event'(구독 사용 한도: 5시간·주간 사용 비율)가 같이 온다
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--append-system-prompt', persona(NAME)];
  if (sessionId) args.push('--resume', sessionId);

  const { code, stdout, stderr } = await runCli({ bin: bin(), args, cwd, input: prompt, label: NAME });
  const events = jsonLines(stdout);
  for (const ev of events) if (ev.type === 'rate_limit_event' && ev.rate_limit_info) limits.noteClaudeLimit(ev.rate_limit_info);
  const data = events.filter(ev => ev.type === 'result').pop() || events.pop();
  if (data && !data.is_error && typeof data.result === 'string') {
    const u = data.usage || {};
    return {
      text: data.result.trim(),
      sessionId: data.session_id || sessionId,
      usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 },
    };
  }
  const e = new Error(shortError(data && data.result, stderr, stdout, `종료 코드 ${code}`));
  e.sessionProblem = /session|resume|conversation/i.test(e.message);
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

async function check() {
  const { code, stdout, stderr } = await runCli({ bin: bin(), args: ['--version'], timeoutMs: 20000, label: NAME });
  if (code !== 0) throw new Error(shortError(stderr, stdout));
  return stdout.trim();
}

module.exports = { id: 'claude', name: NAME, aliases: ['claude', '클로드'], color: 1, run, check };
