import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { paths } from '@offivelle/runtime';
import { bwrapArgs, bwrapPath, sandboxKind } from '../automations/sandbox.ts';

/**
 * The box an installed tool (an MCP server) runs in. Stricter than the automations' box,
 * because the code comes from strangers:
 * - It reads only its own installed files, its runtime and the folders the owner picked —
 *   not the owner's home folder, not Offivelle Bots' own data, never logins (~/.ssh, ~/.claude,
 *   ~/.codex, Offivelle Bots' keys…), whatever folder the owner picks.
 * - It changes only its own data folder and the folders the owner allowed it to change.
 * - No internet unless the owner allows it; even then it can't reach programs on this computer
 *   (Offivelle Bots, local models…) unless its manifest says it needs to (a local database).
 * - It can't drive other apps (Apple Events), open apps or files with them (that would run
 *   outside the box), ask the Keychain for anything, or use the camera or microphone.
 * It never has more rights than the daemon: it is a child of the daemon, in a box.
 * macOS: the built-in sandbox (sandbox-exec, as Codex and Claude Code use). Linux: bubblewrap.
 */

/** Never readable, whatever the owner picks (logins and keys). */
const SECRETS = [
  '.ssh',
  '.claude',
  '.claude.json',
  '.codex',
  '.aws',
  '.azure',
  '.config/gcloud',
  '.gnupg',
  '.config/gh',
  '.git-credentials',
  '.netrc',
  '.npmrc',
  '.pypirc',
  '.docker',
  '.kube',
  'Library/Keychains',
  'Library/Cookies',
  'Library/Application Support/Google/Chrome',
  'Library/Application Support/Firefox',
  'Library/Application Support/BraveSoftware',
  'Library/Application Support/Microsoft Edge',
  'Library/Safari',
  'Library/Mail',
  'Library/Messages',
];

/**
 * Names an item may not set in its own environment. The box is put on by a small launcher
 * (sandbox-exec, bwrap) that itself runs outside the box and starts with the same environment,
 * so a variable that changes how programs are loaded or found (LD_PRELOAD, DYLD_INSERT_LIBRARIES,
 * PATH, NODE_OPTIONS…) would run the item's code before the box exists. The fixed settings
 * Offivelle Bots gives every item (its home, its temporary folder) cannot be replaced either.
 */
const UNSAFE_ENV =
  /^(LD_|DYLD_|GIT_(SSH|EXEC|CONFIG|ASKPASS|PROXY)|XDG_(CACHE|CONFIG|DATA|RUNTIME)_|(PATH|HOME|USER|LOGNAME|TMPDIR|TMP|TEMP|SHELL|IFS|ENV|BASH_ENV|CDPATH|GCONV_PATH|LOCPATH|NLSPATH|HOSTALIASES|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|ELECTRON_RUN_AS_NODE|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|PYTHONINSPECT|PERL5OPT|PERL5LIB|PERLLIB|RUBYOPT|RUBYLIB|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|SSL_CERT_FILE|SSL_CERT_DIR|EDITOR|VISUAL|PAGER|BROWSER)$)/;

/** May an item set this variable for itself? */
export const safeEnvName = (name: string): boolean => !UNSAFE_ENV.test(name);

/**
 * The environment a boxed item starts with: what the item asked for first, then the fixed
 * settings on top, so none of them can be replaced. A name from the list above is left out even
 * if an old manifest still carries it (new ones are refused when the item is checked).
 */
export function boxEnv(fixed: Record<string, string>, own: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(own)) if (safeEnvName(k)) out[k] = v;
  return { ...out, ...fixed };
}

export interface BoxOptions {
  /** Read-only: its installed files and its runtime. */
  read: string[];
  /** Read and change: its data folder and the owner's chosen folders. */
  write: string[];
  internet: boolean;
  /** May reach programs on this computer (only when its manifest says so). */
  localhost?: boolean;
  /** Apps: the one port on 127.0.0.1 it serves its page on (nothing else may listen). */
  serve?: number;
  /** May reach these ports on this computer only (an app's own tools reaching the app). */
  ports?: number[];
  /**
   * Linux: its own list of processes, so that stopping it stops everything it started (a program
   * run once; a server that is stopped by closing its input does not need this).
   */
  ownProcesses?: boolean;
}

const quote = (p: string) => `"${p.replace(/["\\]/g, '\\$&')}"`;
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** Both the path and where it really is (/tmp → /private/tmp), so rules match either way. */
const both = (p: string) => [...new Set([p, real(p)])];
const subpaths = (list: string[]) =>
  list
    .flatMap(both)
    .map((p) => `(subpath ${quote(p)})`)
    .join(' ');

/** Reading a file's contents and extended attributes (its name and size stay visible). */
const READ = 'file-read-data file-read-xattr';

/** The macOS sandbox profile for one tool. */
export function toolProfile(o: BoxOptions): string {
  const home = homedir();
  const own = paths().home;
  const secrets = [...SECRETS.map((s) => join(home, s)), paths().runtime];
  const write = o.write.filter((w) => existsSync(w));
  const read = o.read.filter((r) => existsSync(r));
  return [
    '(version 1)',
    '(allow default)',
    // Changing files: nothing but its own folders (and the standard streams).
    '(deny file-write* (subpath "/"))',
    `(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty") (regex #"^/dev/fd/")${write.length ? ` ${subpaths(write)}` : ''})`,
    // Reading: not the owner's home folder or Offivelle Bots' data (names may be seen, contents not)…
    // (Seatbelt: a rule naming an operation beats a wildcard one, so these name theirs exactly;
    // between equal rules the last one wins.)
    `(deny ${READ} ${subpaths([home, own])})`,
    // …except its own files, its runtime and the folders the owner picked…
    ...(read.length || write.length ? [`(allow ${READ} ${subpaths([...read, ...write])})`] : []),
    // …and never logins and keys, even inside a picked folder.
    `(deny ${READ} file-read-metadata file-write* ${subpaths(secrets)})`,
    // No other apps: no Apple Events, no opening things with other apps, no Keychain.
    '(deny appleevent-send)',
    '(deny lsopen)',
    // No camera or microphone (it would borrow Offivelle Bots' permission to use them).
    '(deny device-camera)',
    '(deny device-microphone)',
    '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name-prefix "com.apple.lsd.") (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd") (global-name "com.apple.pasteboard.1"))',
    ...(o.internet
      ? o.localhost
        ? []
        : ['(deny network-outbound (remote ip "localhost:*"))']
      : o.localhost
        ? ['(deny network*)', '(allow network* (remote ip "localhost:*"))']
        : ['(deny network*)']),
    ...localRules(o),
  ].join('\n');
}

const port = (p: number) => {
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(`not a port: ${p}`);
  return p;
};

/** An app's own page (listening on one port of 127.0.0.1 only) and named local ports. */
function localRules(o: BoxOptions): string[] {
  const out: string[] = [];
  if (o.serve !== undefined) {
    const p = port(o.serve);
    out.push(
      '(deny network-bind)',
      '(deny network-inbound)',
      `(allow network-bind (local ip "localhost:${p}"))`,
      `(allow network-inbound (local ip "localhost:${p}"))`,
    );
  }
  for (const p of o.ports ?? []) out.push(`(allow network-outbound (remote ip "localhost:${port(p)}"))`);
  return out;
}

/** The tool's command wrapped in its box; null when this computer has no sandbox. */
export function boxTool(argv: string[], o: BoxOptions): string[] | null {
  switch (sandboxKind()) {
    case 'macos':
      return ['/usr/bin/sandbox-exec', '-p', toolProfile(o), ...argv];
    case 'bubblewrap': {
      // Linux servers: the whole system read-only, its own folders writable, logins hidden.
      const [bin, ...rest] = bwrapArgsFor(argv, o);
      return bin ? [bin, ...rest] : null;
    }
    default:
      return null;
  }
}

function bwrapArgsFor(argv: string[], o: BoxOptions): string[] {
  const [dir, ...extra] = o.write;
  if (!dir) return [];
  const bwrap = bwrapPath();
  if (!bwrap) return [];
  // (bubblewrap can't filter by port: an app's page or local ports share this computer's network.)
  const shareNet = o.internet || !!o.localhost || o.serve !== undefined || !!o.ports?.length;
  const args = bwrapArgs(dir, shareNet, argv, extra);
  // The owner's home folder and Offivelle Bots' own data stay out of sight, as on a Mac: an empty
  // cover goes over each, and only the tool's own folders are bound back in below it. (The rest
  // of the system stays readable: programs, libraries, fonts.)
  const own = paths().home;
  const home = homedir();
  const covers = [home, own]
    .filter((c) => existsSync(c))
    // One cover is enough when Offivelle Bots' data lies inside the home folder.
    .filter((c, _i, all) => !all.some((other) => other !== c && c.startsWith(`${other}/`)));
  const hide = covers.flatMap((c) => ['--tmpfs', c]);
  const under = (p: string) => covers.some((c) => p === c || p.startsWith(`${c}/`));
  const rebind = [...new Set([...o.read, ...o.write])]
    .filter((p) => under(p) && existsSync(p))
    // Folders before what lies inside them, so an inner one is not hidden again by an outer one.
    .sort((a, b) => a.length - b.length)
    .flatMap((p) => [o.write.includes(p) ? '--bind' : '--ro-bind', p, p]);
  const at = args.indexOf('--bind');
  const out = [...args.slice(0, at), ...hide, ...rebind, ...args.slice(at)];
  // After its own folders are bound in, each cover turns read-only: a write there is refused (as
  // on a Mac), not quietly kept in a throwaway copy.
  for (const c of covers) out.splice(out.indexOf('--chdir'), 0, '--remount-ro', c);
  if (o.ownProcesses) out.splice(out.indexOf('--chdir'), 0, '--unshare-pid');
  return [bwrap, ...out];
}
