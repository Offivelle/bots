import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, hostname, networkInterfaces, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Settings from before the rename (MYWORLD_…) still work: each is copied to its new name
// (OFFIVELLE_…) unless that is set. This runs first, wherever the runtime is imported.
for (const [name, value] of Object.entries(process.env))
  if (
    name.startsWith('MYWORLD_') &&
    value !== undefined &&
    process.env[`OFFIVELLE_${name.slice(8)}`] === undefined
  )
    process.env[`OFFIVELLE_${name.slice(8)}`] = value;

/**
 * Ports are fixed so hooks and bookmarks keep working across restarts.
 * OFFIVELLE_DAEMON_PORT moves the daemon (e.g. a second, throwaway world for tests).
 */
export const DAEMON_HOST = '127.0.0.1';
export const DAEMON_PORT = Number(process.env.OFFIVELLE_DAEMON_PORT) || 7430;
export const WEB_PORT = Number(process.env.OFFIVELLE_WEB_PORT) || 7431;

/** Repo root, resolved from this file so scripts work from any cwd. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * Where the files Offivelle Bots ships with live (floor plan, catalog, seed, the built web app): the repo
 * when run from source, the app bundle's resources in the desktop app (OFFIVELLE_RESOURCES).
 */
export function resourcesRoot(): string {
  return process.env.OFFIVELLE_RESOURCES || REPO_ROOT;
}

let version: string | null = null;
/**
 * The app's version, from one place: the desktop app says which it is (OFFIVELLE_APP_VERSION);
 * from source it is the repository's package.json.
 */
export function appVersion(): string {
  if (version) return version;
  version = process.env.OFFIVELLE_APP_VERSION ?? null;
  if (!version) {
    try {
      const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version?: string };
      version = pkg.version ?? null;
    } catch {
      version = null;
    }
  }
  version ??= '0.0.0';
  return version;
}

/** Running from a packaged app rather than a clone of the source. */
export function packaged(): boolean {
  return Boolean(process.env.OFFIVELLE_RESOURCES);
}

export interface Paths {
  home: string;
  db: string;
  runtime: string;
  tokens: string;
}

let moved = false;
/**
 * Before the rename the data folder was ~/.my-world. The first time, it is moved to ~/.offivelle
 * and the old name is left as a link to it, so paths saved anywhere still lead there.
 */
function moveOldHome(home: string): void {
  if (moved) return;
  moved = true;
  // Never from a test run: a test that falls back to the default folder must not move the
  // owner's real data (it did once, 2026-11-29; the move itself went right).
  if (process.env.VITEST || process.env.OFFIVELLE_NO_MOVE) return;
  const old = join(homedir(), '.my-world');
  try {
    if (existsSync(home) || !existsSync(old) || lstatSync(old).isSymbolicLink()) return;
    renameSync(old, home);
    symlinkSync(home, old, 'junction');
  } catch {
    /* another process moved it first, or it cannot be moved: the old folder keeps working */
  }
}

/** Runtime data lives outside the repo, in ~/.offivelle (override with OFFIVELLE_HOME). */
export function paths(): Paths {
  const set = process.env.OFFIVELLE_HOME;
  const home = set ?? join(homedir(), '.offivelle');
  if (!set) moveOldHome(home);
  const runtime = join(home, 'runtime');
  return { home, db: join(home, 'world.db'), runtime, tokens: join(runtime, 'tokens.json') };
}

export interface Tokens {
  /** Full control of the world from the browser. Exchanged once for an HttpOnly cookie. */
  admin: string;
  /** Can only append Builder hook events. Stored in the gitignored .claude/settings.local.json. */
  ingest: string;
}

function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/**
 * Why the daemon stopped on purpose, as its exit code. Whoever started it (the desktop app) can
 * do the right thing instead of treating it as a crash and starting it again and again.
 */
export const DAEMON_EXIT = {
  /** Another program holds the port it was told to listen on: pick other ports. */
  portBusy: 76,
  /** The world's data file can't be opened (damaged, or not a database): offer a backup. */
  worldUnreadable: 77,
  /** Another daemon already runs this company (see claim.ts): never start a second one. */
  alreadyRunning: 78,
  /** The daemon asks to be started again at once (the owner chose to go back to a backup). */
  restart: 79,
} as const;

/**
 * Read the tokens, creating them (mode 0600) on first run. A token file that can't be read
 * (cut off by a full disk or a crash mid-write) is set aside and new tokens are made: the owner's
 * own window signs in again by itself, phones scan a new code. The alternative was a daemon that
 * could never start.
 */
export function loadOrCreateTokens(): Tokens {
  const p = paths();
  mkdirSync(p.runtime, { recursive: true, mode: 0o700 });
  if (existsSync(p.tokens)) {
    try {
      const parsed = JSON.parse(readFileSync(p.tokens, 'utf8')) as Partial<Tokens>;
      if (
        typeof parsed.admin === 'string' &&
        parsed.admin &&
        typeof parsed.ingest === 'string' &&
        parsed.ingest
      ) {
        return { admin: parsed.admin, ingest: parsed.ingest };
      }
    } catch {
      // not JSON: handled below like any other unusable token file
    }
    renameSync(p.tokens, `${p.tokens}.broken-${Date.now()}`);
  }
  const tokens: Tokens = { admin: newToken(), ingest: newToken() };
  writeFileSync(p.tokens, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  chmodSync(p.tokens, 0o600);
  return tokens;
}

export function webUrl(adminToken?: string): string {
  const base = `http://localhost:${WEB_PORT}/`;
  return adminToken ? `${base}?token=${adminToken}` : base;
}

export const INGEST_PATH = '/v1/ingest/claude-hook';

/** Hook events a watched Claude Code session reports. All observe-only: the daemon always answers `{}`. */
export const WATCHED_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
  'Notification',
  'Stop',
  'StopFailure',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'PostCompact',
] as const;

/** One observe-only HTTP hook entry reporting to the daemon as `agentId`. */
export function ingestHook(ingestToken: string, agentId: string) {
  return {
    type: 'http',
    url: `http://${DAEMON_HOST}:${DAEMON_PORT}${INGEST_PATH}`,
    timeout: 2,
    headers: { Authorization: `Bearer ${ingestToken}`, 'X-Offivelle-Agent': agentId },
  };
}

/** A Claude Code settings object whose hooks report every watched event for `agentId`. */
export function watchedSessionSettings(ingestToken: string, agentId: string) {
  const hooks: Record<string, Array<{ hooks: ReturnType<typeof ingestHook>[] }>> = {};
  for (const event of WATCHED_HOOK_EVENTS) hooks[event] = [{ hooks: [ingestHook(ingestToken, agentId)] }];
  return { hooks };
}

/**
 * PATH for child processes. Apps opened from the Dock or Finder get only the system folders, so add
 * where the official CLIs install themselves: Offivelle Bots' own bin (Codex fetched on demand), Claude
 * Code's native installer (~/.local/bin) and Homebrew. Folders already on PATH keep their order.
 */
export function childPath(base = process.env.PATH ?? ''): string {
  const parts = base.split(delimiter).filter(Boolean);
  const extra = [
    join(paths().home, 'bin'),
    join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  return [...extra.filter((dir) => !parts.includes(dir)), ...parts].join(delimiter);
}

/** What Windows programs need to start at all and to find the person's folders. */
const WINDOWS_KEEP = [
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'PATHEXT',
  'USERPROFILE',
  'USERNAME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'TEMP',
  'TMP',
];

/** Environment for child `claude`/`codex` processes: no API keys, so the owner's subscription login is used. */
export function cleanClaudeEnv(
  interactive = false,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  // Where each CLI keeps its own login (never read by us), so a custom location still works.
  const keep = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'TERM'];
  keep.push('CLAUDE_CONFIG_DIR', 'CODEX_HOME');
  if (interactive) keep.push('COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION');
  if (platform === 'win32') keep.push(...WINDOWS_KEEP);
  const env: NodeJS.ProcessEnv = { PATH: childPath() };
  for (const key of keep) if (process.env[key]) env[key] = process.env[key];
  if (platform !== 'win32') {
    // Claude Code keeps its sign-in in the Mac keychain under the person's account name: without
    // USER it reports "not signed in". A program started outside a login session may lack these.
    env.HOME ??= homedir();
    try {
      const { username } = userInfo();
      env.USER ??= username;
      env.LOGNAME ??= env.USER;
    } catch {
      // no account entry for this user id (a bare container): the CLIs fall back to their own defaults
    }
  }
  return env;
}

/** What this computer is called in the app's own words: "Mac" on a Mac, "PC" on Windows and Linux. */
export const COMPUTER: 'Mac' | 'PC' = process.platform === 'darwin' ? 'Mac' : 'PC';

/**
 * A sentence written for a Mac, said for this computer: "on this Mac" becomes "on this PC".
 * Texts that are really about Macs (Apple's own tools, a Mac's chip) are not passed through this.
 */
export function here(text: string, computer: string = COMPUTER): string {
  return computer === 'Mac' ? text : text.replace(/\bMac\b/g, computer);
}

/** Phone mode (`pnpm dev:phone`): the world page is also served on the home network / Tailscale. */
export function lanEnabled(): boolean {
  return process.env.OFFIVELLE_LAN === '1';
}

/**
 * Addresses a phone can reach this Mac on: private IPv4s (home Wi-Fi / Ethernet), Tailscale
 * (100.64.0.0/10) and <hostname>.local. Self-assigned 169.254.x.x addresses are skipped.
 */
export function lanHosts(): string[] {
  const out: string[] = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      out.push(a.address);
    }
  }
  out.push(`${hostname().replace(/\.local$/, '')}.local`);
  return [...new Set(out)];
}

export function lanUrls(adminToken?: string): string[] {
  return lanHosts().map((h) => `http://${h}:${WEB_PORT}/${adminToken ? `?token=${adminToken}` : ''}`);
}

export { type Claim, claimWorld, readClaim, stillRunning } from './claim.ts';
export { agentBranch, cookieName, worldId, worldScoped } from './world.ts';
