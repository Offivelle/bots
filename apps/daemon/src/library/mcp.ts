import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { type InstalledItem, type LibraryManifest, TOOL_ACCESS } from '@offivelle/protocol';
import { z } from 'zod';
import { HttpError } from '../company.ts';
import { readSecret, removeSecret } from '../connectors/store.ts';
import { safeEnvName } from './box.ts';
import { type LibraryHandler, librarySecretId } from './manager.ts';
import { binEntry, installLock, lockSummary, readLock } from './npm-lock.ts';
import { PYTHON_VERSION, uvEnv, uvPath } from './runtimes.ts';
import type { LibraryTools } from './tools.ts';

const run = promisify(execFile);

/**
 * "Tools for agents": MCP servers installed from the Library. Each one is a program that runs
 * on this computer, only while agents use it, in its own box (box.ts), and agents reach it only
 * through Offivelle Bots' gateway (tools.ts), where the owner's rules apply to every call.
 */

const envName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]{0,63}$/)
  // Not the ones that would run its code before its box exists (box.ts).
  .refine(safeEnvName, 'this variable changes how programs are loaded or found, so an item may not set it');

export const McpSpec = z.object({
  /** What it runs on: Node (an npm package) or Python (a PyPI package). */
  runtime: z.enum(['node', 'python']),
  /** The program: the package's command (its npm "bin" name or Python console script). */
  command: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/),
  /** The package it comes from (shown before installing, checked against the lockfile). */
  package: z.object({ name: z.string().max(214), version: z.string().max(60) }).optional(),
  /** Arguments; may use ${data} (its own folder) and ${option.KEY}. One that names an unset option is left out. */
  args: z.array(z.string().max(500)).max(40).default([]),
  /** Its environment; values may also use ${secret.KEY} (kept in the key store, never in arguments). */
  env: z.record(envName, z.string().max(2000)).default({}),
  /** Python tools: which Python 3. */
  python: z
    .string()
    .regex(/^3\.1[0-4]$/)
    .default(PYTHON_VERSION),
  /** Folder options, and whether it may change them or only read them (default: change). */
  folders: z.record(z.string(), z.enum(['read', 'write'])).default({}),
  /** It reaches programs on this computer (a local database), besides the internet setting. */
  localhost: z.boolean().default(false),
  /**
   * The publisher's reviewed defaults per tool (only used for signed items — a stranger's
   * labels never loosen anything): readOnly, and the starting access.
   */
  tools: z
    .record(
      z.string(),
      z.object({ readOnly: z.boolean().optional(), access: z.enum(TOOL_ACCESS).optional() }),
    )
    .default({}),
  /** Stop it after this many minutes without use. */
  idleMinutes: z.number().int().min(1).max(240).default(10),
  /** The tool is the item's own files (a repository from a link), not a package inside them. */
  self: z.boolean().default(false),
});
export type McpSpec = z.infer<typeof McpSpec>;

// ── Where things live ───────────────────────────────────────────────────────

/** Its own folder for data, caches and temp files (kept when it is removed). */
export const dataDir = (root: string, id: string) => join(root, 'data', id);

// ── Filling in ${…} ──────────────────────────────────────────────────────────

export interface Filled {
  args: string[];
  env: Record<string, string>;
  /** Folders it may read / change (the owner's picks, resolved). */
  read: string[];
  write: string[];
}

const PLACEHOLDER = /\$\{(data|option\.([a-z][a-z0-9_]*)|secret\.([a-z][a-z0-9_]*))\}/g;

const expandHome = (p: string) =>
  p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;

/** The arguments and environment for one start, from the spec, the owner's options and keys. */
export function fill(spec: McpSpec, manifest: LibraryManifest, item: InstalledItem, data: string): Filled {
  const secrets = readSecret<Record<string, string>>(librarySecretId(item.id)) ?? {};
  const types = new Map(manifest.options.map((o) => [o.key, o.type]));
  const read: string[] = [];
  const write: string[] = [];
  for (const o of manifest.options) {
    if (o.type !== 'folder') continue;
    const v = item.settings.options[o.key] ?? o.default;
    if (typeof v !== 'string' || !v) continue;
    const p = expandHome(v);
    if (!p.startsWith('/')) throw new HttpError(400, `${o.label}: give a full folder path`);
    if (!existsSync(p)) throw new HttpError(400, `${o.label}: ${p} doesn't exist`);
    (spec.folders[o.key] === 'read' ? read : write).push(p);
  }
  const sub = (s: string, allowSecrets: boolean): string | null => {
    let missing = false;
    const out = s.replace(PLACEHOLDER, (_m, _all, opt?: string, sec?: string) => {
      if (opt) {
        const v = item.settings.options[opt] ?? manifest.options.find((o) => o.key === opt)?.default;
        if (v === undefined || v === '') {
          missing = true;
          return '';
        }
        return types.get(opt) === 'folder' ? expandHome(String(v)) : String(v);
      }
      if (sec) {
        if (!allowSecrets) throw new HttpError(400, 'keys can only go in its environment, not its arguments');
        const v = secrets[sec];
        if (!v) {
          missing = true;
          return '';
        }
        return v;
      }
      return data;
    });
    return missing ? null : out;
  };
  const args = spec.args.map((a) => sub(a, false)).filter((a): a is string => a !== null);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(spec.env)) {
    const filled = sub(v, true);
    if (filled !== null) env[k] = filled;
  }
  return { args, env, read, write };
}

// ── Installing ──────────────────────────────────────────────────────────────

/** Python packages: a venv from the pinned Python, every wheel checked against its hash, no builds. */
export async function installPython(dir: string, spec: McpSpec, pinned?: { name: string; sha256: string }) {
  const uv = await uvPath();
  const env = uvEnv();
  mkdirSync(env.HOME as string, { recursive: true });
  const req = join(dir, 'requirements.txt');
  if (!existsSync(req)) {
    if (!pinned || !spec.package) throw new Error('it has no requirements.txt, so its parts are not pinned');
    // A package from a link: pin its parts now (versions at least 7 days old), then check them.
    const input = join(dir, 'requested.txt');
    writeFileSync(input, `${spec.package.name}==${spec.package.version}\n`);
    const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
    await run(
      uv,
      [
        'pip',
        'compile',
        '--quiet',
        '--universal',
        '--generate-hashes',
        '--no-header',
        '--only-binary',
        ':all:',
        '--python-version',
        spec.python,
        '--exclude-newer',
        week,
        '--default-index',
        'https://pypi.org/simple',
        input,
        '-o',
        req,
      ],
      { env, cwd: dir, timeout: 300_000 },
    );
    const text = readFileSync(req, 'utf8');
    if (!text.includes(`sha256:${pinned.sha256}`))
      throw new Error(`${spec.package.name} ${spec.package.version} does not match its pinned hash`);
  }
  await run(uv, ['venv', '--quiet', '--python', spec.python, join(dir, '.venv')], {
    env,
    cwd: dir,
    timeout: 600_000,
  });
  await run(
    uv,
    [
      'pip',
      'install',
      '--quiet',
      '--python',
      join(dir, '.venv', 'bin', 'python'),
      '--require-hashes',
      '--no-deps',
      '--only-binary',
      ':all:',
      '--default-index',
      'https://pypi.org/simple',
      '-r',
      req,
    ],
    { env, cwd: dir, timeout: 900_000, maxBuffer: 8 * 1024 * 1024 },
  );
}

/** The program to start, inside the item's folder (checked to exist). */
export function entryFile(dir: string, spec: McpSpec, root?: string): string {
  if (spec.runtime === 'python') {
    const file = join(dir, '.venv', 'bin', spec.command);
    if (!existsSync(file)) throw new Error(`its command “${spec.command}” wasn't installed`);
    return file;
  }
  if (spec.self) return selfEntry(dir, spec.command);
  if (root) return binEntry(dir, root, spec.command);
  throw new Error('it does not say which package to run');
}

/** A repository's own command (its package.json "bin"), inside its folder. */
function selfEntry(dir: string, command: string): string {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    bin?: string | Record<string, string>;
  };
  const bin = typeof pkg.bin === 'string' ? pkg.bin : (pkg.bin?.[command] ?? Object.values(pkg.bin ?? {})[0]);
  if (!bin) throw new Error(`it has no command “${command}”`);
  const file = join(dir, bin);
  if (!file.startsWith(`${dir}${sep}`) || !existsSync(file))
    throw new Error(`its command file ${bin} is missing`);
  return file;
}

/** The npm package a Node tool runs: the one its lockfile depends on directly. */
export function rootPackage(dir: string, spec: McpSpec): string {
  if (spec.package) return spec.package.name;
  const lock = readLock(dir);
  const deps = Object.keys(lock.packages['']?.dependencies ?? {});
  if (deps.length !== 1) throw new Error('its package-lock.json should depend on exactly one package');
  return deps[0] as string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function npmTarball(dir: string): string | undefined {
  try {
    return readdirSync(dir).find((f) => f.endsWith('.tgz'));
  } catch {
    return undefined;
  }
}

/** The "Tools for agents" kind of Library item. */
export function mcpHandler(tools: LibraryTools): LibraryHandler<McpSpec> {
  return {
    kind: 'mcp',
    spec: McpSpec,

    plan(spec, { dir, manifest }) {
      const steps: string[] = [];
      const warnings: string[] = [];
      const pkg = spec.package ? `${spec.package.name} ${spec.package.version}` : manifest.name;
      if (spec.runtime === 'node') {
        if (existsSync(join(dir, 'package-lock.json'))) {
          const lock = readLock(dir);
          const { packages, scripts, problems } = lockSummary(lock);
          if (problems.length)
            throw new HttpError(400, `its lockfile can't be installed safely: ${problems[0]}`);
          if (spec.package) {
            const top = lock.packages[`node_modules/${spec.package.name}`];
            if (top?.version !== spec.package.version)
              throw new HttpError(
                400,
                `its lockfile doesn't pin ${spec.package.name} ${spec.package.version}`,
              );
          }
          steps.push(
            `Installs ${pkg} and ${plural(packages.length - 1, 'part')} it needs from npm, each checked against its pinned fingerprint`,
          );
          if (scripts.length)
            warnings.push(
              `${plural(scripts.length, 'part')} normally run${scripts.length === 1 ? 's' : ''} code while installing (${scripts.slice(0, 3).join(', ')}${scripts.length > 3 ? '…' : ''}). Offivelle Bots never runs it, so ${scripts.length === 1 ? 'that part' : 'those parts'} may not work.`,
            );
        } else if (npmTarball(dir)) {
          steps.push(`Installs ${pkg} from npm, and the parts it needs (versions at least 7 days old)`);
          warnings.push(
            "Its parts aren't pinned by its publisher: Offivelle Bots picks versions at least a week old when installing, but nobody checked them.",
          );
        } else throw new HttpError(400, 'a Node tool needs a package-lock.json (or an npm package)');
        steps.push('Runs on the Node built into Offivelle Bots — nothing for you to install');
      } else {
        if (existsSync(join(dir, 'requirements.txt'))) {
          const lines = readFileSync(join(dir, 'requirements.txt'), 'utf8')
            .split('\n')
            .filter((l) => /^[A-Za-z0-9]/.test(l));
          steps.push(
            `Installs ${pkg} and ${plural(Math.max(0, lines.length - 1), 'part')} it needs from PyPI, each checked against its pinned fingerprint (ready-made only, nothing is built)`,
          );
        } else {
          steps.push(`Installs ${pkg} from PyPI, and the parts it needs (versions at least 7 days old)`);
          warnings.push(
            "Its parts aren't pinned by its publisher: Offivelle Bots picks versions at least a week old when installing, but nobody checked them.",
          );
        }
        steps.push(
          `Runs on Python ${spec.python} (downloaded once into Offivelle Bots' own folder, about 45 MB)`,
        );
      }
      const picked = manifest.options.filter((o) => o.type === 'folder');
      const changes = picked.filter((o) => spec.folders[o.key] !== 'read').map((o) => o.label.toLowerCase());
      const reads = picked.filter((o) => spec.folders[o.key] === 'read').map((o) => o.label.toLowerCase());
      steps.push(
        [
          'Starts only while an agent uses it, in a box: it changes only its own folder',
          changes.length ? ` and the folder you pick (${changes.join(', ')})` : '',
          reads.length ? `, reads the folder you pick (${reads.join(', ')})` : '',
          ", can't see your logins or your other files",
          manifest.permissions.network ? '' : ', and has no internet',
        ].join(''),
      );
      steps.push(
        'Agents reach it only through Offivelle Bots: your rules apply to every call, and every use is logged',
      );
      steps.push(
        "If one of its tools later changes what it says it does, that tool pauses until you've looked",
      );
      // The full command, never shortened (what runs is what the owner reads).
      const shown = (s: string) =>
        s.replace(PLACEHOLDER, (_m, _all, opt?: string, sec?: string) => {
          if (opt) return `‹${manifest.options.find((o) => o.key === opt)?.label ?? opt}›`;
          if (sec) return `‹your key: ${manifest.options.find((o) => o.key === sec)?.label ?? sec}›`;
          return '‹its own folder›';
        });
      const env = Object.entries(spec.env).map(([k, v]) => `${k}=${shown(v)}`);
      steps.push(
        `The exact command: ${spec.runtime === 'node' ? 'node' : 'python'} ${spec.command}${
          spec.args.length ? ` ${spec.args.map(shown).join(' ')}` : ''
        }${env.length ? ` — with ${env.join(', ')}` : ''}`,
      );
      if (manifest.permissions.network)
        warnings.push(
          'It uses the internet: what agents send it can leave this computer, and what it reads from the web is treated as outside content.',
        );
      if (spec.localhost) warnings.push('It can reach programs on this computer (for a local database).');
      return { steps, warnings };
    },

    async install(spec, { dir, manifest, item }) {
      await tools.stop(item.id);
      const data = tools.dataDir(item.id);
      mkdirSync(join(data, '.tmp'), { recursive: true });
      if (spec.runtime === 'node') {
        if (existsSync(join(dir, 'package-lock.json'))) {
          await installLock(dir);
        } else {
          const tgz = npmTarball(dir);
          const src = manifest.source;
          if (!tgz || src.type !== 'npm') throw new Error('a Node tool needs a package-lock.json');
          await lockFromTarball(dir, tgz, src.name);
          await installLock(dir, { local: { [`./${tgz}`]: join(dir, tgz) } });
        }
        entryFile(dir, spec, spec.self ? undefined : rootPackage(dir, spec));
      } else {
        const src = manifest.source;
        await installPython(
          dir,
          spec,
          src.type === 'pypi' ? { name: src.name, sha256: src.sha256 } : undefined,
        );
        entryFile(dir, spec);
      }
      // A first run in its box: the tools it offers are recorded (their fingerprints).
      const list = await tools.recordInstall(item, manifest, spec, dir);
      return { made: { tools: list.map((t) => t.name) } };
    },

    async uninstall(item) {
      await tools.stop(item.id);
      tools.forget(item.id);
      removeSecret(librarySecretId(item.id));
      const data = tools.dataDir(item.id);
      return {
        kept:
          existsSync(data) && readdirSync(data).some((f) => !f.startsWith('.'))
            ? [`Its data stays in ${data} (delete that folder if you don't need it)`]
            : [],
      };
    },

    start: (item) => tools.startItem(item.id).then(() => undefined),
    stop: (item) => tools.stop(item.id),
    health: (item) => tools.health(item.id),
    detect: (dir, source) => detectMcp(dir, source),
  };
}

/**
 * A package from a link with no lockfile: write one with the npm on this computer (scripts off,
 * versions at least 7 days old), with the checked tarball as the package itself.
 */
export async function lockFromTarball(dir: string, tgz: string, name: string): Promise<void> {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'offivelle-tool', private: true, dependencies: { [name]: `file:./${tgz}` } }),
  );
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  try {
    await run(
      'npm',
      [
        'install',
        '--package-lock-only',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--omit=dev',
        `--before=${week}`,
        '--registry=https://registry.npmjs.org/',
      ],
      { cwd: dir, timeout: 300_000, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir } },
    );
  } catch (err) {
    throw new Error(`couldn't pin its parts with npm: ${(err as Error).message.slice(0, 200)}`);
  }
}

// ── Recognising an MCP server in a git repository ───────────────────────────

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'tool';

/**
 * A repository with no Offivelle Bots manifest that is an MCP server we can run without building
 * anything: a Node package with a lockfile whose command file is in the repository. It is
 * marked unverified (nobody checked it), and every tool starts asking.
 */
export function detectMcp(dir: string, source: { url: string; commit: string }): LibraryManifest | null {
  const pkgFile = join(dir, 'package.json');
  if (!existsSync(pkgFile) || !existsSync(join(dir, 'package-lock.json'))) return null;
  let pkg: {
    name?: string;
    version?: string;
    description?: string;
    license?: string;
    bin?: string | Record<string, string>;
    keywords?: string[];
    dependencies?: Record<string, string>;
  };
  try {
    pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  } catch {
    return null;
  }
  const deps = Object.keys(pkg.dependencies ?? {});
  const isMcp =
    deps.some((d) => d.startsWith('@modelcontextprotocol/')) ||
    (pkg.keywords ?? []).some((k) => /^mcp/i.test(k)) ||
    existsSync(join(dir, 'server.json'));
  if (!isMcp || !pkg.bin) return null;
  const bins = typeof pkg.bin === 'string' ? { [basename(pkg.name ?? 'tool')]: pkg.bin } : pkg.bin;
  const [command, file] = Object.entries(bins)[0] ?? [];
  if (!command || !file || !existsSync(join(dir, file))) return null; // needs a build first: not supported
  const owner = new URL(source.url).pathname.split('/').filter(Boolean)[0] ?? 'unknown';
  const repo = basename(new URL(source.url).pathname).replace(/\.git$/, '');
  const version = /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(pkg.version ?? '') ? (pkg.version as string) : '0.0.0';
  return {
    schema: 1,
    id: `git.${slug(owner)}.${slug(repo)}`,
    name: (pkg.name ?? repo).slice(0, 80),
    version,
    kind: 'mcp',
    summary: (pkg.description ?? `An MCP server from ${source.url}`).slice(0, 200),
    category: 'From a link',
    caution:
      'Unverified: Offivelle Bots recognised an MCP server in this repository, but nobody has checked it. Every action asks you first.',
    publisher: { name: owner },
    license: (pkg.license ?? 'unknown').slice(0, 80),
    homepage: source.url,
    source: { type: 'git', url: source.url, commit: source.commit },
    permissions: { network: true, files: [], shell: false, connectors: [] },
    options: [],
    spec: { runtime: 'node', command: command.replace(/[^A-Za-z0-9._-]/g, '-'), self: true },
  };
}
