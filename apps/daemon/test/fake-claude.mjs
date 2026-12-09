// Stand-in for `claude -p --output-format stream-json` in tests: replies by echoing the prompt.
// Prefix option `--auth=none|console` changes what `claude auth status --json` reports.
// Prefix option `--state=<file.json>` reads { auth, version, reject, installed } from a file a test
// can rewrite while the daemon runs (the end-to-end harness uses it).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const all = process.argv.slice(2);
const stateFile = all.find((a) => a.startsWith('--state='))?.slice(8);
let state = {};
try {
  if (stateFile) state = JSON.parse(readFileSync(stateFile, 'utf8'));
} catch {
  state = {};
}
const auth = state.auth ?? all.find((a) => a.startsWith('--auth='))?.slice(7) ?? 'claudeai';
const args = all.filter((a) => !a.startsWith('--auth=') && !a.startsWith('--state='));
// The flags the real CLI lists in `claude --help` (2.1.322) that Offivelle Bots passes.
const FLAGS = [
  '--add-dir <directories...>',
  '--allowedTools <tools...>',
  '--append-system-prompt <prompt>  (also via: --append-system-prompt[-file])',
  '--effort <level>',
  '--include-partial-messages',
  '--input-format <format>',
  '--max-budget-usd <amount>',
  '--mcp-config <configs...>',
  '--model <model>',
  '--output-format <format>',
  '--permission-prompts <mode>',
  '-p, --print',
  '--remote-control [name]',
  '--restricted',
  '--resume [value]',
  '--session-id <uuid>',
  '--settings <file-or-json>',
  '--strict-mcp-config',
  '--tools <tools...>',
  '--verbose',
];
if (args[0] === '--version' || args[0] === '-v') {
  process.stdout.write(`${state.version ?? '2.1.322'} (Claude Code)\n`);
  process.exit(0);
}
if (args.includes('--help') || args.includes('-h')) {
  const listed = FLAGS.filter((f) => !state.reject || !f.split(/[ ,]/).includes(state.reject));
  process.stdout.write(
    `Usage: claude [options] [command] [prompt]\n\nOptions:\n${listed.map((f) => `  ${f}`).join('\n')}\n`,
  );
  process.exit(0);
}
if (state.reject && args.includes(state.reject)) {
  process.stderr.write(`error: unknown option '${state.reject}'\n`);
  process.exit(1);
}
if (args[0] === 'auth' && args[1] === 'status') {
  const status =
    auth === 'none'
      ? { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }
      : auth === 'console'
        ? { loggedIn: true, authMethod: 'console', apiProvider: 'firstParty', email: 'dev@example.com' }
        : {
            loggedIn: true,
            authMethod: 'claude.ai',
            apiProvider: 'firstParty',
            subscriptionType: 'pro',
            email: 'owner@example.com',
          };
  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  process.exit(status.loggedIn ? 0 : 1);
}
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const resumed = flag('--resume');
// Started ahead (voice): the words arrive later as stream-json lines.
const streamed = flag('--input-format') === 'stream-json';
const sessionId = resumed ?? flag('--session-id');
// A conversation Claude Code no longer has: what it really prints (checked 2026-11-30).
// (Asked for by a marker file in the bot's folder: bots get a cleaned environment.)
if (resumed && (await import('node:fs')).existsSync('.fake-claude-forgot')) {
  process.stdout.write(
    `${JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, session_id: resumed, total_cost_usd: 0 })}\n`,
  );
  process.stderr.write(`No conversation found with session ID: ${resumed}\n`);
  process.exit(1);
}
// An API-key run: the settings name a key helper (and the key file must exist while it runs).
let keyHelper = false;
if (flag('--settings')) {
  try {
    const settings = JSON.parse((await import('node:fs')).readFileSync(flag('--settings'), 'utf8'));
    const file = /^cat '(.+)'$/.exec(settings.apiKeyHelper ?? '')?.[1];
    keyHelper = !!file && (await import('node:fs')).readFileSync(file, 'utf8').startsWith('sk-ant-api');
  } catch {
    keyHelper = false;
  }
}
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  const prompt = streamed
    ? input
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l).message.content)
        .join('\n')
    : input.trim();
  out({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
    apiKeySource: prompt.includes('apikey') ? 'ANTHROPIC_API_KEY' : keyHelper ? 'apiKeyHelper' : 'none',
  });
  if (state.fail) {
    // Every turn fails with this text (a plan without the model, a used-up limit…).
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: state.fail });
    return;
  }
  if (prompt.includes('slow')) {
    // Hold the turn open briefly so tests can watch several runs at once.
    const end = Date.now() + 400;
    while (Date.now() < end);
  }
  if (prompt.includes('hit-limit')) {
    // The plan runs out mid-turn.
    out({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'rejected',
        rateLimitType: 'five_hour',
        resetsAt: Math.floor(Date.now() / 1000) + 3600,
      },
    });
    out({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: 'Claude AI usage limit reached',
    });
    return;
  }
  if (prompt.includes('apikey')) {
    setTimeout(() => out({ type: 'result', subtype: 'success', is_error: false }), 2000);
    return;
  }
  if (prompt.includes('make-page')) {
    // Plans the job, then writes a small page into its own folder, as an agent with file access
    // would, ticking its plan as it goes.
    const files = [
      [
        'site/index.html',
        '<link rel="stylesheet" href="style.css"><h1 id="h">Fresh coffee</h1><script src="app.js"></script>',
      ],
      ['site/style.css', 'h1 { color: rgb(120, 60, 20); }'],
      [
        'site/app.js',
        'var h = document.getElementById("h"); h.dataset.ran = "yes"; try { h.dataset.parent = parent.document.title; } catch (e) { h.dataset.parent = "blocked"; } try { h.dataset.cookie = document.cookie; } catch (e) { h.dataset.cookie = "blocked"; }',
      ],
    ];
    const use = (id, name, input, result = {}) => {
      out({
        type: 'assistant',
        session_id: sessionId,
        message: { content: [{ type: 'tool_use', id, name, input }] },
      });
      out({
        type: 'user',
        session_id: sessionId,
        message: { content: [{ type: 'tool_result', tool_use_id: id, ...result }] },
      });
    };
    const plan = (done) =>
      use(`p${done}`, 'TodoWrite', {
        todos: ['Write the page', 'Make it look warm', 'Check that it opens'].map((content, n) => ({
          content,
          status: n < done ? 'completed' : n === done ? 'in_progress' : 'pending',
        })),
      });
    plan(0);
    mkdirSync('site', { recursive: true });
    files.forEach(([file, content], n) => {
      writeFileSync(file, content);
      use(`w${n + 1}`, 'Write', { file_path: `${process.cwd()}/${file}`, content });
      if (n === 0) plan(1);
    });
    plan(2);
    use(
      'c1',
      'Bash',
      { command: 'ls site' },
      { content: [{ type: 'text', text: 'app.js\nindex.html\nstyle.css' }] },
    );
    use(
      'c2',
      'Bash',
      { command: 'open-browser site/index.html --token=sk-ant-abcdefgh12345678' },
      { is_error: true, content: 'open-browser: command not found' },
    );
  }
  if (prompt.includes('research')) {
    out({
      type: 'assistant',
      session_id: sessionId,
      message: { content: [{ type: 'tool_use', id: 't1', name: 'WebSearch', input: { query: 'market' } }] },
    });
    out({
      type: 'user',
      session_id: sessionId,
      message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] },
    });
  }
  const opts = ['--model', '--effort', '--tools', '--add-dir']
    .filter((f) => args.includes(f) && (f !== '--tools' || flag(f).split(',').includes('Write')))
    .map((f) => `${f.slice(2)}=${f === '--add-dir' ? 'home' : flag(f)}`);
  if (args.includes('--add-dir')) opts.push(`cwd=${process.cwd().split(/[\\/]/).slice(-2).join('/')}`);
  if (args.includes('--mcp-config')) opts.push('company-tools');
  if (streamed) opts.push('ready');
  if (flag('--tools')?.includes('Bash')) opts.push(`allowed=${flag('--allowedTools')}`);
  if (prompt.includes('write-slowly')) {
    // The reply arrives word by word (partial messages), then whole.
    const say = (event) =>
      out({ type: 'stream_event', session_id: sessionId, parent_tool_use_id: null, event });
    say({ type: 'message_start' });
    ['Thinking', ' about', ' your', ' coffee', ' shop…'].forEach((text, n) => {
      setTimeout(
        () => say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
        150 * (n + 1),
      );
    });
    setTimeout(() => {
      const whole = 'Here is the finished answer.';
      out({
        type: 'assistant',
        session_id: sessionId,
        message: { content: [{ type: 'text', text: whole }] },
      });
      out({
        type: 'result',
        subtype: 'success',
        is_error: false,
        total_cost_usd: 0.001,
        duration_ms: 5,
        result: whole,
      });
      // Long enough for a slow or busy machine to show the words before they are replaced.
    }, 5000);
    return;
  }
  if (prompt.includes('pressed "Explain simply"')) {
    const plain = 'I made a small page for the shop with a headline. It is ready to look at.';
    out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'text', text: plain }] } });
    out({
      type: 'result',
      subtype: 'success',
      is_error: false,
      total_cost_usd: 0.001,
      duration_ms: 5,
      result: plain,
    });
    return;
  }
  const text = `You said: ${prompt}${resumed ? ' (resumed)' : ''}${opts.length ? ` [${opts.join(' ')}]` : ''}`;
  out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'text', text }] } });
  out({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1 },
  });
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    total_cost_usd: 0.001,
    duration_ms: 5,
    result: text,
  });
});
