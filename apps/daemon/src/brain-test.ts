import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentState } from '@offivelle/protocol';
import { cleanClaudeEnv, paths } from '@offivelle/runtime';
import { redact } from '@offivelle/world-core';
import { codexArgs, runArgs } from './runner.ts';
import { claudeAuth, codexAuth, onClaudePlan } from './system.ts';

/**
 * "Test it": one tiny real turn with a brain, started with the same options an agent's turn gets,
 * so the owner knows it really answers before giving it work. A sign-in that looks fine can still
 * fail on the first job: a plan that does not include the chosen model, a limit that is used up,
 * an update of the tool that changed an option.
 *
 * It costs a few words of the owner's plan (Claude is asked on its smallest model). Nothing is
 * remembered: no agent, no conversation, no event in the world.
 */

export interface BrainTest {
  ok: boolean;
  /** How long the answer took. */
  seconds: number;
  /** What went wrong, in plain words. */
  why?: string;
  /** Which part of Brains fixes it, when one does. */
  fix?: 'claude-install' | 'claude-login' | 'codex-install' | 'codex-login' | 'model' | 'wait';
}

const PROMPT = 'This is a connection test. Reply with exactly one word: ready';
const PERSONA = '# Who you are\nYou are answering a connection test. Reply with exactly one word: ready';
const TIMEOUT_MS = Number(process.env.OFFIVELLE_BRAIN_TEST_MS) || 90_000;

/** The tool's own error, as words the owner can act on. */
export function plainFailure(brain: 'claude' | 'codex', raw: string): Pick<BrainTest, 'why' | 'fix'> {
  const name = brain === 'claude' ? 'Claude' : 'ChatGPT';
  const text = redact(raw).replace(/\s+/g, ' ').trim();
  if (/usage limit|rate.?limit|quota|limit reached|too many requests|\b429\b/i.test(text))
    return {
      why: `Your ${name} plan’s limit is used up for now. It works again when the limit starts over; nothing is wrong with the setup.`,
      fix: 'wait',
    };
  if (
    /model/i.test(text) &&
    /not (supported|available|found|exist)|does not (exist|have access)|unsupported|access to/i.test(text)
  )
    return {
      why: `Your ${name} plan does not include the model that is chosen. Pick another model in Brains.`,
      fix: 'model',
    };
  if (/log ?in|logged in|sign.?in|unauthori[sz]ed|authenticat|invalid api key|\b401\b/i.test(text))
    return {
      why: `${name} is not signed in any more. Sign in again in Brains.`,
      fix: brain === 'claude' ? 'claude-login' : 'codex-login',
    };
  if (/unknown option|unexpected argument|unrecognized/i.test(text))
    return {
      why: `${name}’s program on this computer was updated and no longer understands Offivelle Bots (${text.slice(0, 120)}). Update Offivelle Bots, or send this with “Report a problem”.`,
    };
  if (/ENOTFOUND|ECONN|EAI_AGAIN|network|fetch failed|timed? ?out|offline|could not resolve/i.test(text))
    return { why: `${name} could not be reached. Check the internet connection and try again.` };
  return {
    why: text
      ? `${name} answered with an error: “${text.slice(0, 200)}”`
      : `${name} stopped without an answer.`,
  };
}

/** Run the command, give it the prompt, and collect its lines until it ends (or takes too long). */
function turn(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<{
  lines: Array<Record<string, unknown>>;
  stderr: string;
  timedOut: boolean;
  code: number | null;
}> {
  return new Promise((done) => {
    const [bin = '', ...args] = argv;
    const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines: Array<Record<string, unknown>> = [];
    let buffer = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, TIMEOUT_MS);
    child.stdout.on('data', (d: Buffer) => {
      buffer += d.toString('utf8');
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line.startsWith('{')) {
          try {
            lines.push(JSON.parse(line) as Record<string, unknown>);
          } catch {
            // not one of its event lines
          }
        }
        at = buffer.indexOf('\n');
      }
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-2000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      done({ lines, stderr: err.message, timedOut, code: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ lines, stderr, timedOut, code });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(PROMPT);
  });
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function testBrain(
  brain: 'claude' | 'codex',
  commands: { claude: readonly string[]; codex: readonly string[] },
): Promise<BrainTest> {
  const t0 = Date.now();
  const seconds = () => Math.round((Date.now() - t0) / 100) / 10;
  const no = (why: string, fix?: BrainTest['fix']): BrainTest => ({
    ok: false,
    seconds: seconds(),
    why,
    ...(fix ? { fix } : {}),
  });

  // Signed in at all? (The same checks a real turn makes first.)
  if (brain === 'claude') {
    const auth = await claudeAuth(commands.claude);
    if (auth.missing) return no('Claude Code is not installed on this computer yet.', 'claude-install');
    if (!onClaudePlan(auth))
      return no(
        auth.loggedIn
          ? 'Claude Code is signed in to an API account, not to your Claude plan. Sign in with your Claude subscription.'
          : 'Claude is not signed in yet.',
        'claude-login',
      );
  } else {
    const auth = await codexAuth(commands.codex);
    if (auth !== 'chatgpt')
      return no(
        auth === 'apikey'
          ? 'Codex is signed in with an API key, not with your ChatGPT plan. Sign in with ChatGPT.'
          : 'ChatGPT is not connected yet.',
        'codex-login',
      );
  }

  // Its own empty folder, so nothing of a project is read, and a throwaway instructions file.
  const dir = join(paths().home, 'tmp', `brain-test-${randomUUID()}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const personaFile = join(dir, 'persona.md');
  writeFileSync(personaFile, PERSONA);
  const agent = {
    id: 'brain-test',
    name: 'Connection test',
    kind: 'managed',
    provider: brain,
    toolTier: 'talk',
    // Claude: its smallest model, so the test costs next to nothing. ChatGPT: the model the
    // agents will really use (whether the plan includes it is what most often goes wrong).
    model: brain === 'claude' ? 'haiku' : 'default',
    effort: 'default',
  } as unknown as AgentState;
  try {
    const argv =
      brain === 'claude'
        ? [
            ...commands.claude,
            '-p',
            '--output-format',
            'stream-json',
            '--verbose',
            '--permission-prompts',
            'none',
            ...runArgs(agent, personaFile),
            '--session-id',
            randomUUID(),
          ]
        : [...commands.codex, 'exec', ...codexArgs(agent, { persona: PERSONA }), '-'];
    const res = await turn(argv, dir, cleanClaudeEnv());
    if (res.timedOut)
      return no(
        `${brain === 'claude' ? 'Claude' : 'ChatGPT'} did not answer within ${Math.round(TIMEOUT_MS / 1000)} seconds. Check the internet connection and try again.`,
      );
    let answered = false;
    let failure = '';
    for (const line of res.lines) {
      if (brain === 'claude') {
        if (line.type !== 'result') continue;
        if (line.is_error) failure = str(line.result) || str(line.subtype);
        else answered = true;
      } else {
        const item = line.item as Record<string, unknown> | undefined;
        if (line.type === 'item.completed' && item?.type === 'agent_message') answered = true;
        if (line.type === 'error') failure ||= str(line.message);
        if (line.type === 'turn.failed')
          failure = str((line.error as Record<string, unknown>)?.message) || failure;
      }
    }
    if (answered && !failure) return { ok: true, seconds: seconds() };
    return { ok: false, seconds: seconds(), ...plainFailure(brain, failure || res.stderr) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
