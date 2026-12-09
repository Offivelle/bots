import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, normalize, relative } from 'node:path';

/**
 * Installing a Node tool's dependencies safely, without npm.
 *
 * A package tarball alone has no node_modules. Running `npm install` would resolve version
 * ranges at install time (a dependency could change under us — the postmark-mcp lesson) and
 * runs install scripts. Instead every Node tool comes with a lockfile (package-lock.json, v2+)
 * that pins every package to an exact tarball and its sha512. Offivelle Bots downloads each tarball
 * from the npm registry, checks it against the lockfile, and unpacks it where npm would put it.
 * Nothing runs while installing: no install scripts, no builds, no .bin links (tools are
 * started by the path in their package.json). Parts that need an install script (native
 * builds) are listed, so the owner sees they may not work.
 */

export interface LockPackage {
  version?: string;
  resolved?: string;
  integrity?: string;
  dev?: boolean;
  optional?: boolean;
  devOptional?: boolean;
  inBundle?: boolean;
  link?: boolean;
  hasInstallScript?: boolean;
  os?: string[];
  cpu?: string[];
  license?: string;
  bin?: Record<string, string> | string;
  dependencies?: Record<string, string>;
}

export interface Lockfile {
  name?: string;
  lockfileVersion: number;
  packages: Record<string, LockPackage>;
}

const REGISTRY = 'https://registry.npmjs.org/';
const MAX_TOTAL = 400 * 1024 * 1024;
/** The system's tar (not whatever is first on PATH). */
// (On Windows: the one that comes with Windows. A tar from Git's tools, earlier on PATH, reads
// "C:\…" as the name of another computer.)
export const TAR =
  [
    '/usr/bin/tar',
    '/bin/tar',
    ...(process.platform === 'win32'
      ? [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\tar.exe`]
      : []),
  ].find((p) => existsSync(p)) ?? 'tar';

export function readLock(dir: string): Lockfile {
  const file = join(dir, 'package-lock.json');
  if (!existsSync(file)) throw new Error('it has no package-lock.json, so its parts are not pinned');
  const lock = JSON.parse(readFileSync(file, 'utf8')) as Lockfile;
  if (!lock || typeof lock !== 'object' || (lock.lockfileVersion ?? 0) < 2 || !lock.packages)
    throw new Error('its package-lock.json is too old (version 2 or newer is needed)');
  return lock;
}

/** Whether npm would skip this package here (optional parts for other systems). */
function otherSystem(p: LockPackage): boolean {
  const fits = (list: string[] | undefined, value: string) => {
    if (!list?.length) return true;
    const allowed = list.filter((x) => !x.startsWith('!'));
    if (list.includes(`!${value}`)) return false;
    return allowed.length === 0 || allowed.includes(value);
  };
  return !fits(p.os, process.platform) || !fits(p.cpu, process.arch);
}

/** What will be installed: one entry per package folder, and what needs a careful look. */
export function lockSummary(lock: Lockfile): {
  packages: Array<{ path: string; pkg: LockPackage }>;
  scripts: string[];
  problems: string[];
} {
  const packages: Array<{ path: string; pkg: LockPackage }> = [];
  const scripts: string[] = [];
  const problems: string[] = [];
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (path === '') continue;
    if (pkg.dev || pkg.devOptional) continue;
    if (pkg.inBundle) continue; // inside its parent's tarball
    const name = path.replace(/^.*node_modules\//, '');
    if (!path.startsWith('node_modules/') || pkg.link) {
      problems.push(`${name} is a link to a local folder`);
      continue;
    }
    if (otherSystem(pkg)) continue;
    if (!pkg.resolved || !pkg.integrity) {
      problems.push(`${name} has no pinned download`);
      continue;
    }
    if (!pkg.resolved.startsWith(REGISTRY) && !pkg.resolved.startsWith('file:')) {
      problems.push(`${name} comes from outside the npm registry (${pkg.resolved.slice(0, 60)})`);
      continue;
    }
    if (pkg.hasInstallScript) scripts.push(`${name}@${pkg.version ?? '?'}`);
    packages.push({ path, pkg });
  }
  return { packages, scripts, problems };
}

/** Check bytes against an SRI integrity string ("sha512-…", possibly several). */
export function matchesIntegrity(bytes: Buffer, integrity: string): boolean {
  const options = integrity
    .split(/\s+/)
    .map((s) => /^(sha512|sha384|sha256|sha1)-(.+)$/.exec(s))
    .filter((m): m is RegExpExecArray => !!m);
  // The strongest one listed decides.
  const order = ['sha512', 'sha384', 'sha256', 'sha1'];
  options.sort((a, b) => order.indexOf(a[1] as string) - order.indexOf(b[1] as string));
  const best = options[0];
  if (!best) return false;
  return (
    createHash(best[1] as string)
      .update(bytes)
      .digest('base64') === best[2]
  );
}

function inside(root: string, rel: string): string {
  const p = normalize(join(root, rel));
  const r = relative(root, p);
  if (!r || r.startsWith('..')) throw new Error(`refusing path ${rel}`);
  return p;
}

async function download(url: string): Promise<Buffer> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
      if (!res.ok) throw new Error(`${new URL(url).host} said ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error('download failed');
}

/**
 * Install every package the lockfile pins into `dir/node_modules`. `local` maps a `file:`
 * dependency (a tarball already checked by the Library) to its file.
 */
export async function installLock(
  dir: string,
  opts: { local?: Record<string, string>; concurrency?: number } = {},
): Promise<{ packages: number; bytes: number; scripts: string[] }> {
  const lock = readLock(dir);
  const { packages, scripts, problems } = lockSummary(lock);
  if (problems.length) throw new Error(`its lockfile can't be installed safely: ${problems.join('; ')}`);
  rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
  const tmp = join(dir, '.npm-tmp');
  mkdirSync(tmp, { recursive: true });
  let bytes = 0;
  let next = 0;
  const one = async ({ path, pkg }: { path: string; pkg: LockPackage }) => {
    const resolved = pkg.resolved as string;
    let data: Buffer;
    if (resolved.startsWith('file:')) {
      const rel = resolved.slice(5).replace(/^\.\//, '');
      const file = opts.local?.[rel] ?? opts.local?.[`./${rel}`];
      if (!file) throw new Error(`${path} points to a local file that wasn't checked`);
      data = readFileSync(file);
    } else {
      data = await download(resolved);
    }
    if (!matchesIntegrity(data, pkg.integrity as string))
      throw new Error(`${path.replace(/^.*node_modules\//, '')} does not match its pinned hash`);
    bytes += data.length;
    if (bytes > MAX_TOTAL) throw new Error('its parts are larger than 400 MB together');
    const dest = inside(dir, path);
    mkdirSync(dest, { recursive: true });
    const archive = join(tmp, `${createHash('sha1').update(path).digest('hex')}.tgz`);
    writeFileSync(archive, data);
    // npm tarballs hold one top folder ("package/"); the system tar refuses absolute paths and "..".
    execFileSync(TAR, ['-xzf', archive, '-C', dest, '--strip-components=1', '--no-same-owner'], {
      stdio: 'pipe',
      timeout: 120_000,
    });
    rmSync(archive, { force: true });
  };
  const workers = Array.from({ length: opts.concurrency ?? 8 }, async () => {
    while (next < packages.length) {
      const job = packages[next++];
      if (job) await one(job);
    }
  });
  try {
    await Promise.all(workers);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  // Once everything is unpacked (nothing else is writing there).
  if (existsSync(join(dir, 'node_modules'))) plainModes(join(dir, 'node_modules'));
  return { packages: packages.length, bytes, scripts };
}

/**
 * Modes as npm leaves them: folders 755, files 644 (755 when they were runnable). Some
 * packages ship folders nobody may write or even read, which would stop them from loading
 * and from ever being removed or updated.
 */
export function plainModes(root: string): void {
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      chmodSync(p, 0o755);
      plainModes(p);
    } else if (e.isFile()) chmodSync(p, lstatSync(p).mode & 0o111 ? 0o755 : 0o644);
  }
}

/** The file a package's command runs (its package.json "bin"). */
export function binEntry(dir: string, pkgName: string, command: string): string {
  const pkgDir = inside(dir, join('node_modules', pkgName));
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
    name?: string;
    bin?: string | Record<string, string>;
  };
  const bin =
    typeof pkg.bin === 'string'
      ? pkg.bin
      : (pkg.bin?.[command] ??
        (Object.keys(pkg.bin ?? {}).length === 1 ? Object.values(pkg.bin ?? {})[0] : undefined));
  if (!bin) throw new Error(`${pkgName} has no command “${command}”`);
  const file = inside(pkgDir, bin);
  if (!existsSync(file)) throw new Error(`${pkgName}'s command file ${bin} is missing`);
  return file;
}
