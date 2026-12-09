/**
 * How fast does an agent start answering out loud? `pnpm voice:latency [agentId] [models…]`
 *
 * Times Claude Code (the owner's own `claude` login) the two ways an agent can run a voice turn:
 *   cold — a new `claude -p --resume` process per turn (how agents run today);
 *   warm — one long-lived `claude -p --input-format stream-json` process fed turn after turn;
 *   ready — a new process per turn as today, but started ahead (a few seconds before the words
 *           arrive) and waiting on stream-json input: one process per turn, without its startup.
 * For each turn it reports when the first words arrive, when the first sentence is complete
 * (when a voice could start speaking) and when the turn ends. Uses the agent's real persona so
 * the prompt is the size agents actually send. Runs in a scratch folder; costs a few short turns.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { cleanClaudeEnv, paths } from '../packages/runtime/src/index.ts';

const [agentArg, ...modelArgs] = process.argv.slice(2);
const agentId = agentArg ?? 'ceo';
const models = modelArgs.length > 0 ? modelArgs : ['default', 'sonnet', 'haiku'];
const persona = join(paths().home, 'personas', `${agentId}.md`);
if (!existsSync(persona)) throw new Error(`No persona for "${agentId}" at ${persona}`);

const VOICE =
  'This is a spoken conversation: answer in one or two short sentences of plain speech, no markdown.';
const QUESTIONS = [
  'Quick one: what should we focus on this week?',
  'What is one risk you see right now?',
  'Give me a name idea for our newsletter.',
];
const cwd = mkdtempSync(join(tmpdir(), 'mw-voice-latency-'));

interface Timing {
  firstWords: number;
  firstSentence: number;
  done: number;
  text: string;
}

const baseArgs = (model: string) => [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--include-partial-messages',
  '--permission-prompts',
  'none',
  '--restricted',
  '--strict-mcp-config',
  '--tools',
  'Read,Grep,Glob',
  '--append-system-prompt-file',
  persona,
  ...(model === 'default' ? [] : ['--model', model]),
];

/** Reads one turn's stream: first text delta, first sentence end, result. */
function watchTurn(lines: AsyncIterator<string>, start: number): Promise<Timing> {
  return (async () => {
    let text = '';
    let firstWords = Number.NaN;
    let firstSentence = Number.NaN;
    for (;;) {
      const next = await lines.next();
      if (next.done) throw new Error('claude exited mid-turn');
      let line: {
        type?: string;
        event?: { type?: string; delta?: { type?: string; text?: string } };
        is_error?: boolean;
        result?: string;
      };
      try {
        line = JSON.parse(next.value);
      } catch {
        continue;
      }
      const delta = line.type === 'stream_event' ? line.event?.delta : undefined;
      if (delta?.type === 'text_delta' && delta.text) {
        if (Number.isNaN(firstWords)) firstWords = performance.now() - start;
        text += delta.text;
        if (Number.isNaN(firstSentence) && /[.!?](\s|$)/.test(text))
          firstSentence = performance.now() - start;
      }
      if (line.type === 'result') {
        if (line.is_error) throw new Error(`claude: ${line.result ?? 'error'}`);
        const done = performance.now() - start;
        return { firstWords, firstSentence: Number.isNaN(firstSentence) ? done : firstSentence, done, text };
      }
    }
  })();
}

async function cold(model: string): Promise<Timing[]> {
  const session = randomUUID();
  const out: Timing[] = [];
  for (const [i, q] of QUESTIONS.entries()) {
    const start = performance.now();
    const child = spawn(
      'claude',
      [...baseArgs(model), ...(i === 0 ? ['--session-id', session] : ['--resume', session])],
      { cwd, env: cleanClaudeEnv(), stdio: ['pipe', 'pipe', 'ignore'] },
    );
    child.stdin.end(`${q}\n\n${VOICE}`);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    out.push(await watchTurn(lines, start));
    await new Promise((r) => child.once('close', r));
  }
  return out;
}

async function ready(model: string): Promise<Timing[]> {
  const session = randomUUID();
  const out: Timing[] = [];
  for (const [i, q] of QUESTIONS.entries()) {
    const child = spawn(
      'claude',
      [
        ...baseArgs(model),
        '--input-format',
        'stream-json',
        ...(i === 0 ? ['--session-id', session] : ['--resume', session]),
      ],
      { cwd, env: cleanClaudeEnv(), stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    await new Promise((r) => setTimeout(r, 4000)); // started while the owner is still talking
    const start = performance.now();
    child.stdin.end(
      `${JSON.stringify({ type: 'user', message: { role: 'user', content: `${q}\n\n${VOICE}` } })}\n`,
    );
    out.push(await watchTurn(lines, start));
    await new Promise((r) => child.once('close', r));
  }
  return out;
}

async function warm(model: string): Promise<{ startup: number; turns: Timing[] }> {
  const start = performance.now();
  const child = spawn('claude', [...baseArgs(model), '--input-format', 'stream-json'], {
    cwd,
    env: cleanClaudeEnv(),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const say = (text: string) =>
    child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
  // Warm-up: what an agent would do when voice mode opens, before anyone speaks.
  say('(Voice mode is starting. Reply with exactly: Ready.)');
  await watchTurn(lines, start);
  const startup = performance.now() - start;
  const turns: Timing[] = [];
  for (const q of QUESTIONS) {
    const t = performance.now();
    say(`${q}\n\n${VOICE}`);
    turns.push(await watchTurn(lines, t));
  }
  child.stdin.end();
  child.kill('SIGTERM');
  return { startup, turns };
}

const ms = (n: number) => `${(n / 1000).toFixed(2)} s`;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? Number.NaN;
};
const row = (label: string, ts: Timing[]) =>
  `  ${label.padEnd(6)} first words ${ms(median(ts.map((t) => t.firstWords)))} · first sentence ${ms(
    median(ts.map((t) => t.firstSentence)),
  )} · whole reply ${ms(median(ts.map((t) => t.done)))}   (medians of ${ts.length})`;

console.log(`Agent: ${agentId} · persona ${persona} · scratch ${cwd}\n`);
for (const model of models) {
  const c = await cold(model);
  const r = await ready(model);
  const w = await warm(model);
  console.log(`${model}`);
  console.log(row('cold', c));
  console.log(row('ready', r));
  console.log(row('warm', w.turns));
  console.log(`  warm process ready after ${ms(w.startup)} (once, when voice mode opens)`);
  console.log(`  e.g. "${w.turns[0]?.text.trim().slice(0, 90)}"\n`);
}
