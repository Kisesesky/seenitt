// GPT — 내 맥에 로그인된 Codex CLI(ChatGPT 계정)를 실행해서 답을 받는다. (API 키 없음)
// codex exec --json 은 한 줄에 하나씩 이벤트(JSON)를 내보낸다.
//   thread.started { thread_id }  → 다음에 이어서 대화할 때 쓰는 id
//   item.completed { item: { type: 'agent_message', text } } → 답변
//   turn.failed / error → 실패

const { findBin, runCli, jsonLines, shortError } = require('../lib/cli');
const { persona } = require('./persona');

const NAME = 'GPT';
const bin = () => findBin('CODEX_BIN', 'codex');

async function runOnce({ prompt, sessionId, cwd, images = [] }) {
  // Codex에는 따로 시스템 안내를 넣는 옵션이 없어서, 새 대화의 첫 메시지 앞에 붙인다.
  const message = sessionId ? prompt : `${persona(NAME)}\n\n${prompt}`;
  const common = ['--json', '--skip-git-repo-check'];
  // 사진은 --image=경로1,경로2 로 직접 넘긴다 (= 로 붙여야 뒤의 메시지를 사진 경로로 착각하지 않음)
  const img = images.length ? [`--image=${images.join(',')}`] : [];
  const args = sessionId
    ? ['exec', ...common, 'resume', sessionId, ...img, message]
    : ['exec', ...common, ...img, message];

  const { code, stdout, stderr } = await runCli({ bin: bin(), args, cwd, label: NAME });
  const events = jsonLines(stdout);
  const started = events.find(e => e.type === 'thread.started');
  const replies = events
    .filter(e => e.type === 'item.completed' && e.item && e.item.type === 'agent_message')
    .map(e => e.item.text);
  const failed = events.find(e => e.type === 'turn.failed' || e.type === 'error');

  if (replies.length && !failed) {
    const done = events.filter(e => e.type === 'turn.completed').pop();
    const u = (done && done.usage) || {};
    return {
      text: replies.join('\n\n').trim(),
      sessionId: (started && started.thread_id) || sessionId,
      usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 },
    };
  }
  const reason = failed && ((failed.error && failed.error.message) || failed.message);
  const e = new Error(shortError(reason, stderr, `GPT가 답을 주지 않았어요 (종료 코드 ${code})`));
  e.sessionProblem = /session|thread|resume|not found/i.test(e.message);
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

module.exports = { id: 'gpt', name: NAME, aliases: ['gpt', 'GPT', '지피티', '챗GPT', 'codex'], color: 3, run, check };
