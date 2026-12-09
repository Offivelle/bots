import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { paths } from '@offivelle/runtime';
import { fetchFile } from './fetch.ts';
import { TAR } from './npm-lock.ts';

/**
 * The runtimes installed tools need, so the owner installs nothing themselves.
 *
 * Decision: nothing is bundled into the app (it stays small). What's needed is downloaded on
 * first use from the project's official release, checked against a sha256 pinned here, into
 * Offivelle Bots' own runtimes folder (~/.offivelle/runtimes, or OFFIVELLE_HOME/runtimes):
 * - Node: Offivelle Bots already is one. From source the daemon runs on Node; in the Mac app it runs
 *   in Electron, whose binary is Node with ELECTRON_RUN_AS_NODE=1. That is checked once; only if
 *   it fails (e.g. a build with the RunAsNode fuse off) is the official Node downloaded.
 * - Python: uv, at a pinned version, which installs a pinned Python (python-build-standalone,
 *   checked by uv against the hashes built into it) the first time a Python tool is installed.
 * npm itself is never needed: tools come with a lockfile and Offivelle Bots fetches each package
 * by its pinned hash (see npm-lock.ts).
 */

type Target = `${NodeJS.Platform}-${string}`;
const target = (): Target => `${process.platform}-${process.arch}`;

export const UV_VERSION = '0.12.21';
const UV: Partial<Record<Target, { name: string; sha256: string }>> = {
  'darwin-arm64': {
    name: 'uv-aarch64-apple-darwin',
    sha256: 'b88bda573e566ef9bced66b155fe0408626fbbc053aee1c30ba686f0728c9447',
  },
  'darwin-x64': {
    name: 'uv-x86_64-apple-darwin',
    sha256: '2b336763b396ec6afa20c5a8b083538ca7402445b868311979d740a4344c17d8',
  },
  'linux-arm64': {
    name: 'uv-aarch64-unknown-linux-gnu',
    sha256: '030b69227b40af8c1981b7301793dc66e71ed3c796ea8688209dd268bd91ec51',
  },
  'linux-x64': {
    name: 'uv-x86_64-unknown-linux-gnu',
    sha256: '23f02075b652bb1df64178cfae41b5caf160822e720e2663568f3f5d63bc52c0',
  },
};

export const NODE_VERSION = '24.21.0';
const NODE: Partial<Record<Target, string>> = {
  'darwin-arm64': 'bed7eea5325e1108f32ce5228ddd6a5f0f08a499ee42aa7442aea583702f6057',
  'darwin-x64': '1462cb3b3046b815cf8ea436d3da450ec1a9f11dac7e5a46b0ada5305d7e8097',
  'linux-arm64': '724282c3b43aec998aa9527380465b45d229e021b58035f5f4f63095eabfe5d5',
  'linux-x64': '6e1db87ef58b8819e5d5402eff1536491b18edd8eb7bee5ef7897876e88dc5ff',
};

/** The Python every Python tool runs on (a tool may ask for another 3.x in its spec). */
export const PYTHON_VERSION = '3.12';

export const runtimesDir = () => join(paths().home, 'runtimes');

/** The folders a running tool may read its runtime from (inside its box). */
export function runtimeReadDirs(node?: NodeRuntime): string[] {
  const out = [runtimesDir()];
  if (node) out.push(node.root);
  return out;
}

const busy = new Map<string, Promise<string>>();

/** Download a pinned release archive once, check it, unpack it into runtimes/<name>. */
function unpackOnce(name: string, url: string, sha256: string, binary: string): Promise<string> {
  const dest = join(runtimesDir(), name);
  const bin = join(dest, binary);
  if (existsSync(bin)) return Promise.resolve(bin);
  const running = busy.get(name);
  if (running) return running;
  const job = (async () => {
    const tmp = join(runtimesDir(), `.${name}-${process.pid}-${Date.now()}`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    try {
      const archive = join(tmp, 'download.tar.gz');
      await fetchFile(url, sha256, archive);
      const out = join(tmp, 'out');
      mkdirSync(out);
      // The system tar refuses absolute paths and ".." in archives.
      execFileSync(TAR, ['-xzf', archive, '-C', out, '--strip-components=1'], {
        stdio: 'pipe',
        timeout: 300_000,
      });
      if (!existsSync(join(out, binary))) throw new Error(`${url} has no ${binary}`);
      rmSync(dest, { recursive: true, force: true });
      renameSync(out, dest);
      return bin;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      busy.delete(name);
    }
  })();
  busy.set(name, job);
  return job;
}

/** The pinned uv, downloaded on first use. */
export function uvPath(): Promise<string> {
  if (process.env.OFFIVELLE_UV) return Promise.resolve(process.env.OFFIVELLE_UV);
  const pin = UV[target()];
  if (!pin) return Promise.reject(new Error(`Python tools aren't available on ${target()} yet`));
  return unpackOnce(
    `uv-${UV_VERSION}`,
    `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${pin.name}.tar.gz`,
    pin.sha256,
    'uv',
  );
}

/**
 * How uv runs for Offivelle Bots: its own cache and Pythons, no config files from anywhere (a
 * repository's uv.toml can't redirect it), only Pythons it downloaded itself, and nothing from
 * the owner's environment (no keys, no index settings).
 */
export function uvEnv(): Record<string, string> {
  const root = runtimesDir();
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: join(root, 'uv-home'),
    LANG: process.env.LANG || 'en_US.UTF-8',
    UV_NO_CONFIG: '1',
    UV_CACHE_DIR: join(root, 'uv-cache'),
    UV_PYTHON_INSTALL_DIR: join(root, 'python'),
    UV_PYTHON_PREFERENCE: 'only-managed',
    UV_PYTHON_DOWNLOADS: 'automatic',
    UV_NO_PROGRESS: '1',
  };
}

export interface NodeRuntime {
  /** The program to start. */
  command: string;
  /** What it needs in its environment (ELECTRON_RUN_AS_NODE for Electron). */
  env: Record<string, string>;
  /** Its install folder (readable inside the box). */
  root: string;
  /** Where it came from, in plain words. */
  from: 'self' | 'electron' | 'download' | 'custom';
}

let nodeCache: Promise<NodeRuntime> | undefined;

function probe(command: string, env: Record<string, string>): boolean {
  const r = spawnSync(command, ['-e', 'process.stdout.write(process.versions.node)'], {
    env: { PATH: '/usr/bin:/bin', ...env },
    timeout: 20_000,
    encoding: 'utf8',
  });
  const major = Number(/^(\d+)\./.exec(r.stdout ?? '')?.[1] ?? 0);
  return r.status === 0 && major >= 20;
}

/** The folder a Node binary is installed in (…/bin/node → …). */
function installRoot(bin: string): string {
  const real = realpathSync(bin);
  const dir = dirname(real);
  return dir.endsWith('/bin') ? dirname(dir) : dir;
}

/** A Node to run Node tools with: this process's own (checked), or the pinned download. */
export function nodeRuntime(): Promise<NodeRuntime> {
  nodeCache ??= (async (): Promise<NodeRuntime> => {
    const custom = process.env.OFFIVELLE_MCP_NODE;
    if (custom) return { command: custom, env: {}, root: installRoot(custom), from: 'custom' };
    const electron = !!process.versions.electron;
    const env: Record<string, string> = electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
    if (probe(process.execPath, env)) {
      return {
        command: process.execPath,
        env,
        root: electron ? appBundle(process.execPath) : installRoot(process.execPath),
        from: electron ? 'electron' : 'self',
      };
    }
    const sha = NODE[target()];
    if (!sha) throw new Error(`Node tools aren't available on ${target()} yet`);
    const name = `node-v${NODE_VERSION}-${process.platform}-${process.arch}`;
    const bin = await unpackOnce(
      `node-${NODE_VERSION}`,
      `https://nodejs.org/dist/v${NODE_VERSION}/${name}.tar.gz`,
      sha,
      'bin/node',
    );
    return { command: bin, env: {}, root: dirname(dirname(bin)), from: 'download' };
  })();
  nodeCache.catch(() => {
    nodeCache = undefined;
  });
  return nodeCache;
}

/** The .app an Electron binary lives in (so the whole bundle is readable in the box). */
function appBundle(bin: string): string {
  const real = realpathSync(bin);
  const i = real.indexOf('.app/Contents/');
  return i > 0 ? real.slice(0, i + 4) : dirname(real);
}

/** For tests: forget the checked Node. */
export function resetRuntimes(): void {
  nodeCache = undefined;
}
