import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { NO_BOX } from '@offivelle/protocol';

/**
 * Runs an automation's script in a box: it may write only in its own run folder (its temp
 * folder is in there too), can't read logins (~/.ssh, ~/.claude, ~/.codex, Offivelle Bots' keys), and
 * reaches the internet only if the owner allowed it.
 * - macOS: the built-in sandbox (the same one Codex uses); without internet it can still reach
 *   Offivelle Bots on this machine (connected apps, company memory).
 * - Linux (servers): bubblewrap; without internet the script has no network at all. It still
 *   reaches Offivelle Bots (connected apps, company memory) through a socket file in its run folder,
 *   which leads only to Offivelle Bots' own address on this machine (see socketBridge).
 * - No sandbox available: automations don't run, unless the owner sets
 *   OFFIVELLE_UNSANDBOXED_AUTOMATIONS=1 (then only the approved-files check protects them).
 */

const SANDBOX = '/usr/bin/sandbox-exec';
const SECRETS = [
  '.ssh',
  '.claude',
  '.codex',
  '.aws',
  '.gnupg',
  '.config/gh',
  '.netrc',
  '.my-world/runtime',
  '.offivelle/runtime',
  'Library/Keychains',
];

/**
 * Where bubblewrap is on this computer. The system's own places first (only an administrator can
 * put a program there), then wherever else the owner's PATH has one (other Linux flavours).
 */
export function bwrapPath(): string | undefined {
  const system = ['/usr/bin', '/bin', '/usr/local/bin'];
  for (const dir of [...system, ...(process.env.PATH ?? '').split(':').filter(Boolean)]) {
    const p = join(dir, 'bwrap');
    if (existsSync(p)) return p;
  }
  return undefined;
}

/** bubblewrap arguments: the whole system read-only, the run folder writable, logins hidden. */
export function bwrapArgs(
  runDir: string,
  internet: boolean,
  argv: string[],
  writable: string[] = [],
): string[] {
  const home = homedir();
  const hide = SECRETS.map((p) => join(home, p))
    .filter((p) => existsSync(p))
    .flatMap((p) => ['--tmpfs', p]);
  return [
    '--die-with-parent',
    '--new-session',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    ...hide,
    '--bind',
    runDir,
    runDir,
    ...writable.flatMap((w) => ['--bind', w, w]),
    ...(internet ? [] : ['--unshare-net']),
    '--chdir',
    runDir,
    '--',
    ...argv,
  ];
}
const quote = (p: string) => `"${p.replace(/["\\]/g, '\\$&')}"`;

export function sandboxProfile(runDir: string, internet: boolean, writable: string[] = []): string {
  const home = homedir();
  const secrets = SECRETS.map((p) => `(subpath ${quote(join(home, p))})`).join(' ');
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write* (subpath "/"))',
    `(allow file-write* (subpath ${quote(realpathSync(runDir))}) ${writable.map((w) => `(subpath ${quote(realpathSync(w))})`).join(' ')} (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty"))`,
    `(deny file-read* ${secrets})`,
    ...(internet ? [] : ['(deny network*)', '(allow network* (remote ip "localhost:*"))']),
  ].join('\n');
}

export type SandboxKind = 'macos' | 'bubblewrap' | 'none';

let bwrapWorks: boolean | undefined;

/** bubblewrap is installed and can really make a box here (Docker's default settings block it). */
function bwrapUsable(): boolean {
  if (bwrapWorks !== undefined) return bwrapWorks;
  const bin = bwrapPath();
  bwrapWorks =
    !!bin &&
    spawnSync(bin, ['--ro-bind', '/', '/', '--unshare-net', '--', 'true'], { timeout: 5000 }).status === 0;
  return bwrapWorks;
}

export function sandboxKind(): SandboxKind {
  if (process.platform === 'darwin' && existsSync(SANDBOX)) return 'macos';
  if (process.platform === 'linux' && bwrapUsable()) return 'bubblewrap';
  return 'none';
}

export const canSandbox = () => sandboxKind() !== 'none';

/**
 * Why this computer has no safety box, in plain words for the owner: shown wherever something
 * that only runs in the box is not available. (How to put it right on Linux is on the Help page.)
 */
export function noBoxReason(
  platform: NodeJS.Platform = process.platform,
  installed: boolean = !!bwrapPath(),
): string {
  if (platform === 'win32') return NO_BOX.windows;
  if (platform === 'linux') return installed ? NO_BOX.blocked : NO_BOX.missing;
  return NO_BOX.none;
}

/**
 * A program wrapped in the box (for MCP servers that run on this machine): only `dir` and the
 * owner's chosen folders are writable, logins are hidden. Null when no sandbox works here.
 */
export function boxArgv(
  argv: string[],
  opts: { dir: string; internet: boolean; writable?: string[] },
): string[] | null {
  const writable = (opts.writable ?? []).filter((w) => existsSync(w));
  switch (sandboxKind()) {
    case 'macos':
      return [SANDBOX, '-p', sandboxProfile(opts.dir, opts.internet, writable), ...argv];
    case 'bubblewrap':
      return [bwrapPath() as string, ...bwrapArgs(opts.dir, opts.internet, argv, writable)];
    default:
      return null;
  }
}

export interface RunResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
  timedOut: boolean;
}

const MAX_OUTPUT = 1024 * 1024;

/**
 * Linux without internet: the box has its own empty network, so it can't reach Offivelle Bots at
 * 127.0.0.1. A socket file in the run folder (inside the box) leads there instead, and only
 * there: every connection goes to that one address, and the run token is still checked.
 * Undefined when the address isn't this machine or the socket can't be made.
 */
export async function socketBridge(
  dir: string,
  url: string,
): Promise<{ path: string; close: () => void } | undefined> {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return undefined;
  }
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) || !target.port) return undefined;
  const path = join(dir, '.offivelle.sock');
  rmSync(path, { force: true });
  const server = createServer((sock) => {
    const up = connect(Number(target.port), host === 'localhost' ? '127.0.0.1' : host);
    sock.pipe(up).pipe(sock);
    sock.on('error', () => up.destroy());
    up.on('error', () => sock.destroy());
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(path, () => resolve());
    });
  } catch {
    return undefined;
  }
  return {
    path,
    close: () => {
      server.close();
      rmSync(path, { force: true });
    },
  };
}

export async function runBoxed(opts: {
  argv: string[];
  cwd: string;
  env: Record<string, string>;
  internet: boolean;
  stdin?: string;
  timeoutMs: number;
}): Promise<RunResult> {
  const [cmd, ...args] = opts.argv;
  if (!cmd)
    return Promise.resolve({
      ok: false,
      code: null,
      stdout: '',
      stderr: 'no command',
      ms: 0,
      timedOut: false,
    });
  const kind = sandboxKind();
  if (kind === 'none' && process.env.OFFIVELLE_UNSANDBOXED_AUTOMATIONS !== '1') {
    return Promise.resolve({
      ok: false,
      code: null,
      stdout: '',
      stderr: `${noBoxReason()} So automations do not run here. (On your own server: see docs/cloud.md, or set OFFIVELLE_UNSANDBOXED_AUTOMATIONS=1 to run them anyway.)`,
      ms: 0,
      timedOut: false,
    });
  }
  const boxed =
    kind === 'macos'
      ? [SANDBOX, '-p', sandboxProfile(opts.cwd, opts.internet), cmd, ...args]
      : kind === 'bubblewrap'
        ? [bwrapPath() as string, ...bwrapArgs(opts.cwd, opts.internet, [cmd, ...args])]
        : [cmd, ...args];
  const t0 = Date.now();
  // A private temp folder inside the run folder: nothing shared with other programs.
  const tmp = join(opts.cwd, '.tmp');
  mkdirSync(tmp, { recursive: true });
  const bridge =
    kind === 'bubblewrap' && !opts.internet && opts.env.OFFIVELLE_MCP_URL
      ? await socketBridge(opts.cwd, opts.env.OFFIVELLE_MCP_URL)
      : undefined;
  return new Promise<RunResult>((resolve) => {
    const child = spawn(boxed[0] as string, boxed.slice(1), {
      cwd: opts.cwd,
      env: {
        ...opts.env,
        // Scripts written before the rename read MYWORLD_…: they get the same values under it.
        ...Object.fromEntries(
          Object.entries(opts.env)
            .filter(([k]) => k.startsWith('OFFIVELLE_'))
            .map(([k, v]) => [`MYWORLD_${k.slice(10)}`, v]),
        ),
        TMPDIR: tmp,
        TMP: tmp,
        TEMP: tmp,
        ...(bridge ? { OFFIVELLE_MCP_SOCKET: bridge.path } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += d.toString('utf8');
    });
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, opts.timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      bridge?.close();
      resolve({
        ok: false,
        code: null,
        stdout,
        stderr: `${stderr}${err.message}`,
        ms: Date.now() - t0,
        timedOut,
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      bridge?.close();
      resolve({
        ok: code === 0 && !timedOut,
        code,
        stdout: stdout.slice(0, MAX_OUTPUT),
        stderr,
        ms: Date.now() - t0,
        timedOut,
      });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(opts.stdin ?? '');
  });
}
