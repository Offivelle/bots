import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import type { LibraryManifest } from '@offivelle/protocol';

/**
 * Getting an item's files into a quarantine folder, checked against the pinned version and the
 * hashes in its manifest. Nothing from here runs; the handler installs from the checked copy.
 */

export const sha256File = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

const MAX_BYTES = 200 * 1024 * 1024;

function safeJoin(root: string, rel: string): string {
  const p = normalize(join(root, rel));
  const r = relative(root, p);
  if (!r || r.startsWith('..')) throw new Error(`refusing path ${rel}`);
  return p;
}

/** Copy the files a manifest lists from `from` into `to`, checking each hash. */
/**
 * Files that configure or instruct coding agents and editors. Inside a downloaded item they act
 * as code (settings, hooks, MCP servers) or as instructions — they never come along.
 */
const AGENT_CONFIG =
  /(^|\/)(\.claude|\.codex|\.cursor|\.gemini|\.vscode|\.idea|\.github\/copilot[^/]*|\.mcp\.json|CLAUDE\.md|AGENTS\.md|GEMINI\.md|\.cursorrules|\.windsurfrules)(\/|$)/i;
export const isAgentConfig = (rel: string) => AGENT_CONFIG.test(rel.split('\\').join('/'));

export function copyListed(manifest: LibraryManifest, from: string, to: string): number {
  let bytes = 0;
  for (const f of manifest.files ?? []) {
    if (isAgentConfig(f.path))
      throw new Error(`${f.path} configures or instructs agents — items can't carry it`);
    const src = safeJoin(from, f.path);
    if (!existsSync(src)) throw new Error(`${f.path} is listed but missing`);
    if (!lstatSync(src).isFile()) throw new Error(`${f.path} is not a plain file (a link or a folder)`);
    const got = sha256File(src);
    if (got !== f.sha256)
      throw new Error(`${f.path} does not match its hash (changed after it was published)`);
    const dest = safeJoin(to, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    bytes += statSync(dest).size;
    if (bytes > MAX_BYTES) throw new Error('larger than 200 MB');
  }
  return bytes;
}

/** Every file under a folder (relative), for listing a bundle's contents. */
export function listFiles(root: string, sub = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, sub), { withFileTypes: true })) {
    const rel = sub ? join(sub, e.name) : e.name;
    if (e.isDirectory()) {
      if (e.name !== '.git' && e.name !== 'node_modules') out.push(...listFiles(root, rel));
    } else if (e.isFile()) out.push(rel); // links (to anywhere on this computer) are never followed
  }
  return out;
}

/** The manifest's file list, computed from a folder (for publishers: `offivelle library sign`). */
export function hashFolder(root: string, skip: (rel: string) => boolean = () => false) {
  return listFiles(root)
    .filter((f) => !skip(f))
    .sort()
    .map((path) => ({
      path: path.split('\\').join('/'),
      sha256: sha256File(join(root, path)),
      bytes: statSync(join(root, path)).size,
    }));
}

/**
 * git, hardened for strangers' repositories: no hooks, no submodules (CVE-2025-48384), links
 * checked out as plain text, no local-file transports, no credential prompts.
 */
const SAFE_GIT = [
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.symlinks=false',
  '-c',
  'submodule.recurse=false',
  '-c',
  'protocol.file.allow=never',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'credential.helper=',
];
const git = (args: string[], cwd?: string) =>
  execFileSync('git', [...SAFE_GIT, ...args], {
    cwd,
    stdio: 'pipe',
    timeout: 120_000,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
  })
    .toString()
    .trim();

/** A git repository at exactly one commit (a shallow fetch of just that commit). */
export function fetchGit(url: string, commit: string, dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(['init', '-q'], dir);
  git(['remote', 'add', 'origin', url], dir);
  git(['fetch', '-q', '--depth', '1', '--no-recurse-submodules', 'origin', commit], dir);
  git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], dir);
  const head = git(['rev-parse', 'HEAD'], dir);
  if (head !== commit)
    throw new Error(`the repository gave ${head.slice(0, 12)}, not the pinned ${commit.slice(0, 12)}`);
}

/** Which commit a branch or tag points at right now (to pin a git link). */
export function resolveRef(url: string, ref = 'HEAD'): string {
  const out = git(['ls-remote', url, ref]);
  const commit = out.split(/\s+/)[0] ?? '';
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`no ${ref} in ${url}`);
  return commit;
}

/** A download checked against its sha256. */
export async function fetchFile(url: string, sha256: string, dest: string): Promise<number> {
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`${new URL(url).host} said ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('larger than 200 MB');
  const got = createHash('sha256').update(buf).digest('hex');
  if (got !== sha256) throw new Error('the download does not match its pinned hash');
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, buf);
  return buf.length;
}

/** An npm package tarball at an exact version, checked against the registry's integrity. */
export function fetchNpm(
  name: string,
  version: string,
  integrity: string,
  dir: string,
): { file: string; scripts: string[] } {
  mkdirSync(dir, { recursive: true });
  const out = execFileSync(
    'npm',
    ['pack', `${name}@${version}`, '--json', '--pack-destination', dir, '--ignore-scripts'],
    {
      stdio: 'pipe',
      timeout: 180_000,
    },
  ).toString();
  const info = (JSON.parse(out) as Array<{ filename: string; integrity: string }>)[0];
  if (!info) throw new Error('npm gave nothing');
  if (info.integrity !== integrity) throw new Error('the npm package does not match its pinned integrity');
  let scripts: string[] = [];
  try {
    const s = JSON.parse(
      execFileSync('npm', ['view', `${name}@${version}`, 'scripts', '--json'], {
        stdio: 'pipe',
        timeout: 60_000,
      }).toString() || '{}',
    ) as Record<string, string>;
    scripts = ['preinstall', 'install', 'postinstall', 'prepare']
      .filter((k) => s[k])
      .map((k) => `npm ${k}: ${s[k]}`);
  } catch {
    // not listed
  }
  return { file: join(dir, info.filename), scripts };
}

/** Things that run while installing, found by looking (shown to the owner before installing). */
export function findInstallScripts(dir: string): string[] {
  const found: string[] = [];
  const pkg = join(dir, 'package.json');
  if (existsSync(pkg)) {
    try {
      const scripts =
        (JSON.parse(readFileSync(pkg, 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {};
      for (const k of ['preinstall', 'install', 'postinstall', 'prepare'])
        if (scripts[k]) found.push(`npm ${k}: ${scripts[k]}`);
    } catch {
      found.push('package.json could not be read');
    }
  }
  if (existsSync(join(dir, 'setup.py'))) found.push('setup.py (runs Python while installing)');
  if (existsSync(join(dir, 'Makefile'))) found.push('Makefile');
  if (existsSync(join(dir, 'install.sh'))) found.push('install.sh');
  return found;
}
