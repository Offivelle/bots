// Stand-in for `codex exec --json` in tests: replies by echoing the prompt and the options it got.
// Prefix option `--auth=apikey|none` changes what `codex login status` reports.
// Prefix option `--state=<file.json>` reads { auth, version, reject } from a file a test can rewrite
// while the daemon runs (the end-to-end harness uses it).
import { readFileSync } from 'node:fs';

const all = process.argv.slice(2);
const stateFile = all.find((a) => a.startsWith('--state='))?.slice(8);
let state = {};
try {
  if (stateFile) state = JSON.parse(readFileSync(stateFile, 'utf8'));
} catch {
  state = {};
}
const auth = state.auth ?? all.find((a) => a.startsWith('--auth='))?.slice(7) ?? 'chatgpt';
const args = all.filter((a) => !a.startsWith('--auth=') && !a.startsWith('--state='));
// The flags the real CLI lists in `codex exec --help` (0.160.1) that Offivelle Bots passes.
const FLAGS = [
  '--json',
  '--skip-git-repo-check',
  '--ignore-user-config',
  '-c, --config',
  '-m, --model',
  '-i, --image',
];
if (args[0] === '--version' || args[0] === '-V') {
  process.stdout.write(`codex-cli ${state.version ?? '0.160.1'}\n`);
  process.exit(0);
}
if (args.includes('--help') || args.includes('-h')) {
  const listed = FLAGS.filter((f) => !f.includes(state.reject ?? '\u0000'));
  const sub = args[0] === 'login' ? '      --device-auth\n' : '';
  process.stdout.write(
    `Usage: codex ${args[0] === '--help' ? '' : args[0]} [OPTIONS]\n\nCommands:\n  resume\n  status  Show login status\n\nOptions:\n${sub}${listed.map((f) => `  ${f}`).join('\n')}\n`,
  );
  process.exit(0);
}
if (state.reject && args.includes(state.reject)) {
  process.stderr.write(`error: unexpected argument '${state.reject}' found\n`);
  process.exit(2);
}

if (args[0] === 'login' && args[1] === '--device-auth') {
  // Codex's device sign-in: a link and a one-time code; the owner signs in on the website.
  process.stdout.write(
    '\u001b[90mFollow these steps to sign in with ChatGPT\u001b[0m\n' +
      '1. Open this link\n   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n' +
      '2. Enter this one-time code\n   \u001b[94mABCD-12345\u001b[0m\n',
  );
  await new Promise((done) => setTimeout(done, 150));
  process.exit(auth === 'none' ? 1 : 0);
}

if (args[0] === 'login' && args[1] === 'status') {
  console.log(
    auth === 'chatgpt'
      ? 'Logged in using ChatGPT'
      : auth === 'apikey'
        ? 'Logged in using an API key'
        : 'Not logged in',
  );
  process.exit(auth === 'none' ? 1 : 0);
}

const resumed = args[1] === 'resume';
const values = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
const config = Object.fromEntries(
  values('-c').map((kv) => {
    const at = kv.indexOf('=');
    return [kv.slice(0, at), kv.slice(at + 1).replace(/^"|"$/g, '')];
  }),
);
const images = values('-i');
const threadId = resumed ? args.at(-2) : 'thread-1';

let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  const prompt = input.trim();
  if (resumed && threadId === 'gone') {
    process.stderr.write('Error: no rollout found for thread id gone\n');
    process.exit(1);
  }
  out({ type: 'thread.started', thread_id: threadId });
  out({ type: 'turn.started' });
  if (state.fail) {
    // Every turn fails with this text (a plan without the model, a used-up limit…).
    out({ type: 'error', message: state.fail });
    out({ type: 'turn.failed', error: { message: state.fail } });
    return;
  }
  if (prompt.includes('fail')) {
    out({ type: 'error', message: 'You have hit your usage limit.' });
    out({ type: 'turn.failed', error: { message: 'You have hit your usage limit.' } });
    return;
  }
  if (prompt.includes('research')) {
    out({ type: 'item.started', item: { id: 'w', type: 'web_search', query: '' } });
    out({ type: 'item.completed', item: { id: 'w', type: 'web_search', query: 'market size' } });
    out({
      type: 'item.started',
      item: { id: 'c', type: 'command_execution', command: "/bin/zsh -lc 'ls'", status: 'in_progress' },
    });
    out({
      type: 'item.completed',
      item: {
        id: 'c',
        type: 'command_execution',
        command: "/bin/zsh -lc 'ls'",
        exit_code: 0,
        status: 'completed',
      },
    });
  }
  const opts = [
    `model=${values('-m')[0] ?? '-'}`,
    `effort=${config.model_reasoning_effort ?? '-'}`,
    `sandbox=${config.sandbox_mode}`,
    `approval=${config.approval_policy}`,
    args.includes('--ignore-user-config') ? 'own-config-ignored' : 'own-config-USED',
    config.developer_instructions?.includes('# Who you are') ? 'persona' : 'no-persona',
    config['features.computer_use'] === 'false' ? 'locked' : 'UNLOCKED',
    ...(images.length ? [`images=${images.length}`] : []),
    ...(config.model_provider ? [`provider=${config.model_provider}`] : []),
    ...(process.env.OFFIVELLE_OPENAI_KEY ? ['apikey-env'] : []),
  ];
  const text = `You said: ${prompt}${resumed ? ' (resumed)' : ''} [${opts.join(' ')}]`;
  out({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text } });
  out({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 50, output_tokens: 10 } });
});
