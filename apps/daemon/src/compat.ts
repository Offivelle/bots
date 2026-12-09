import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanClaudeEnv } from '@offivelle/runtime';
import { codexBin } from './system.ts';

/**
 * Do the installed AI tools still understand what Offivelle Bots says to them?
 *
 * Claude Code and Codex update themselves, often several times a week. If one drops or renames an
 * option the runner passes, every turn fails with a line of the tool's own error text and the
 * owner has no idea why. This asks each tool for its option list (`--help`: no AI is used, so it
 * costs nothing) and compares it with the options the runner really passes. The answer is shown
 * where the owner connects a brain and goes into problem reports.
 */
const run = promisify(execFile);

/** Every option the runner, the setup screens and Remote Control pass to `claude`. */
export const CLAUDE_OPTIONS = [
  '-p',
  '--output-format',
  '--include-partial-messages',
  '--verbose',
  '--permission-prompts',
  '--restricted',
  '--strict-mcp-config',
  '--tools',
  '--allowedTools',
  '--append-system-prompt-file',
  '--add-dir',
  '--model',
  '--effort',
  '--mcp-config',
  '--settings',
  '--max-budget-usd',
  '--resume',
  '--session-id',
  '--input-format',
  '--remote-control',
] as const;

/** Every option the runner passes to `codex exec`. */
export const CODEX_OPTIONS = [
  '--json',
  '--skip-git-repo-check',
  '--ignore-user-config',
  '-c',
  '-m',
  '-i',
] as const;

/** The newest versions this release of Offivelle Bots was run against. */
export const TESTED = { claude: '2.1.325', codex: '0.169.0' } as const;

export interface Compat {
  /** `ok`: every option is there. `broken`: some are gone. `unknown`: the tool didn't answer. */
  state: 'ok' | 'broken' | 'unknown';
  version?: string;
  /** The options this version no longer lists. */
  missing: string[];
  /** Newer than anything this release was run against (not a problem by itself). */
  newer: boolean;
}

/**
 * Whether a tool's help text lists an option. Help texts write options as `--name`, `--name <x>`,
 * `-x, --name`, and sometimes fold two into one (`--append-system-prompt[-file]`).
 */
export function helpLists(help: string, option: string): boolean {
  const at = (text: string) => {
    let from = 0;
    for (;;) {
      const i = help.indexOf(text, from);
      if (i < 0) return false;
      const before = i === 0 ? ' ' : (help[i - 1] ?? ' ');
      const after = help[i + text.length] ?? ' ';
      // Not the middle of a longer option (`--model` inside `--model-fallback`).
      if (!/[\w-]/.test(before) && !/[\w-]/.test(after)) return true;
      from = i + 1;
    }
  };
  if (at(option)) return true;
  const folded = /^(--[\w-]+)-(\w+)$/.exec(option);
  return !!folded && help.includes(`${folded[1]}[-${folded[2]}]`);
}

export function missingOptions(help: string, options: readonly string[]): string[] {
  return options.filter((o) => !helpLists(help, o));
}

/** Compares dotted version numbers: is `a` newer than `b`? */
export function newerThan(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const [x, y] = [a, b].map((v) => (v.match(/\d+/g) ?? []).map(Number));
  for (let i = 0; i < Math.max(x?.length ?? 0, y?.length ?? 0); i++) {
    const d = (x?.[i] ?? 0) - (y?.[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

const versionIn = (text: string) => /\d+\.\d+\.\d+/.exec(text)?.[0];

async function ask(bin: string, args: string[]): Promise<string | null> {
  try {
    const { stdout, stderr } = await run(bin, args, {
      timeout: 10_000,
      env: cleanClaudeEnv(),
      windowsHide: true,
    });
    return `${stdout}\n${stderr}`;
  } catch {
    return null;
  }
}

const cache = new Map<string, Compat>();

async function check(
  key: string,
  bin: string,
  pre: string[],
  helpArgs: string[][],
  options: readonly string[],
  tested: string,
): Promise<Compat> {
  const version = versionIn((await ask(bin, [...pre, '--version'])) ?? '');
  if (!version) return { state: 'unknown', missing: [], newer: false };
  const hit = cache.get(`${key}@${version}`);
  if (hit) return hit;
  const helps = await Promise.all(helpArgs.map((a) => ask(bin, [...pre, ...a])));
  if (helps.some((h) => !h))
    return { state: 'unknown', version, missing: [], newer: newerThan(version, tested) };
  const missing = missingOptions(helps.join('\n'), options);
  const result: Compat = {
    state: missing.length > 0 ? 'broken' : 'ok',
    version,
    missing,
    newer: newerThan(version, tested),
  };
  cache.set(`${key}@${version}`, result);
  return result;
}

/** `command` is how Claude Code is started (tests pass a stand-in). */
export function claudeCompat(
  command: readonly string[] = [process.env.OFFIVELLE_CLAUDE_BIN ?? 'claude'],
): Promise<Compat> {
  const [bin = 'claude', ...pre] = command;
  return check(`claude:${command.join(' ')}`, bin, pre, [['--help']], CLAUDE_OPTIONS, TESTED.claude);
}

export function codexCompat(command: readonly string[] = [codexBin()]): Promise<Compat> {
  const [bin = 'codex', ...pre] = command;
  return check(`codex:${command.join(' ')}`, bin, pre, [['exec', '--help']], CODEX_OPTIONS, TESTED.codex);
}

/** For tests. */
export function forgetCompat(): void {
  cache.clear();
}
