// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} are Library placeholders the daemon fills in, not JS templates

import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, normalize, relative } from 'node:path';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import {
  type InstalledItem,
  type LibraryManifest,
  type OpenedApp,
  SYSTEM_AGENT_ID,
} from '@offivelle/protocol';
import { here, paths, worldScoped } from '@offivelle/runtime';
import { z } from 'zod';
import { noBoxReason } from '../automations/sandbox.ts';
import { HttpError } from '../company.ts';
import { readSecret, removeSecret } from '../connectors/store.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import { boxEnv, boxTool, safeEnvName } from './box.ts';
import { ContainerTool, NEEDS_TOOL } from './container.ts';
import { type Guard, startGuard } from './guard.ts';
import { type Library, type LibraryHandler, librarySecretId, removeTree } from './manager.ts';
import { McpSpec } from './mcp.ts';
import { installLock, type Lockfile, lockSummary, readLock, TAR } from './npm-lock.ts';
import { nodeRuntime, runtimeReadDirs } from './runtimes.ts';
import type { LibraryTools, ToolSource } from './tools.ts';

/**
 * "Apps with a window": full open-source apps (a whiteboard, automations, a private GitHub…)
 * that run on this computer, open in their own window, and stop when nobody uses them.
 *
 * Two ways to run:
 * - native: the project's own program (an official release for macOS) or a Node app, in the
 *   same box as installed tools (box.ts), serving its page on 127.0.0.1 only;
 * - container: bigger apps (a database inside) with Apple's container tool, from an image
 *   pinned by its digest, each in its own small Linux machine, its port on 127.0.0.1 only.
 *
 * Either way the owner reaches the page through Offivelle Bots' door (guard.ts), its data stays in
 * its own folder (backed up before every update, kept when it is removed unless the owner says
 * delete), the internet is off unless the owner allows it, and agents use it only through its
 * own MCP tools with a limited account, through the gateway (tools.ts) and the owner's rules.
 */

const envName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]{0,63}$/)
  // Not the ones that would run its code before its box exists (box.ts).
  .refine(safeEnvName, 'this variable changes how programs are loaded or found, so an item may not set it');
const urlPath = z
  .string()
  .max(300)
  .regex(/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/);
const relPath = z.string().regex(/^[A-Za-z0-9._-][A-Za-z0-9._/-]{0,199}$/);

const NativeSpec = z.object({
  /** node: a Node app from npm (pinned by the item's lockfile); binary: the release download. */
  runtime: z.enum(['node', 'binary']),
  /** node: the package (none: the item's own files), and the file in it that serves the page. */
  package: z.string().max(214).optional(),
  entry: relPath.optional(),
  /** binary: the program's name (inside the download when it is an archive). */
  program: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,80}$/)
    .optional(),
  /** Arguments: ${port}, ${url}, ${data}, ${option.KEY} (never keys). */
  args: z.array(z.string().max(500)).max(40).default([]),
  /** Its environment: also ${secret.KEY} and ${random.NAME} (made once, kept with its data). */
  env: z.record(envName, z.string().max(2000)).default({}),
  /** Its settings files, written into its data folder before each start (same ${…}). */
  config: z
    .array(z.object({ path: relPath, text: z.string().max(20_000) }))
    .max(5)
    .default([]),
});

const ContainerSpec = z.object({
  /** The port it serves its page on inside the container. */
  port: z.number().int().min(1).max(65535),
  // (Inside its own small machine an app may set any variable: nothing of this computer starts with them.)
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/), z.string().max(2000)).default({}),
  /** Folders inside the container kept in its data folder on this computer. */
  volumes: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
        target: z.string().regex(/^\/[A-Za-z0-9._/-]{0,200}$/),
      }),
    )
    .max(6)
    .default([]),
  memory: z
    .string()
    .regex(/^\d{1,5}[MG]$/)
    .default('2G'),
  cpus: z.number().int().min(1).max(8).default(2),
  args: z.array(z.string().max(500)).max(20).default([]),
});

/** How agents use the app: its own MCP address, or a server in a box that talks to the app. */
const AppMcp = z.discriminatedUnion('via', [
  /** A server (the app's own, or a small adapter) in a box; ${app.url} is the app's address. */
  z.object({ via: z.literal('stdio'), server: McpSpec }),
  /** The app's own MCP address; its key goes in a header (${secret.KEY}). */
  z.object({
    via: z.literal('http'),
    path: urlPath,
    headers: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,60}$/), z.string().max(2000)).default({}),
    tools: McpSpec.shape.tools,
    idleMinutes: McpSpec.shape.idleMinutes,
  }),
]);
type AppMcp = z.infer<typeof AppMcp>;

export const AppSpec = z
  .object({
    runs: z.enum(['native', 'container']),
    native: NativeSpec.optional(),
    container: ContainerSpec.optional(),
    /** Where its window opens. */
    open: urlPath.default('/'),
    /** A page that answers once it is ready. */
    health: urlPath.default('/'),
    /** How long it may take to start (bigger apps take longer the first time). */
    startSeconds: z.number().int().min(5).max(900).default(90),
    /** It stops after this many minutes nobody used it (an open window keeps it going). */
    idleMinutes: z.number().int().min(5).max(1440).default(30),
    /** Apps that keep their work only in memory: saved to its data folder when it stops, given back when it starts. */
    keep: z.object({ get: urlPath, put: urlPath }).optional(),
    mcp: AppMcp.optional(),
    /** How the owner makes the key agents use, in plain words. */
    keyHelp: z.string().max(800).optional(),
  })
  .refine((s) => (s.runs === 'native' ? !!s.native : !!s.container), {
    message: 'say how it runs (its native or container details)',
  })
  .refine((s) => s.native?.runtime !== 'binary' || !!s.native.program, {
    message: 'a program from a release needs its name',
  })
  .refine((s) => s.native?.runtime !== 'node' || !!s.native.entry, {
    message: 'a Node app needs the file that serves its page',
  });
export type AppSpec = z.infer<typeof AppSpec>;

// ── Small helpers ───────────────────────────────────────────────────────────

/**
 * Ports of the owner's own Offivelle Cluster (7420) and Offivelle Bots — every world of it, one
 * pair each from 7430 — never given to an app.
 */
const RESERVED = (p: number) => (p >= 7420 && p <= 7629) || (p >= 7520 && p <= 7560);

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

async function freePort(avoid: number[] = []): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => {
        const a = s.address();
        const p = typeof a === 'object' && a ? a.port : 0;
        s.close(() => resolve(p));
      });
    });
    if (port && !RESERVED(port) && !avoid.includes(port)) return port;
  }
  throw new Error('no free port on this computer');
}

function inside(root: string, rel: string): string {
  const p = normalize(join(root, rel));
  const r = relative(root, p);
  if (!r || r.startsWith('..')) throw new Error(`refusing path ${rel}`);
  return p;
}

const PLACEHOLDER =
  /\$\{(port|url|data|option\.([a-z][a-z0-9_]*)|secret\.([a-z][a-z0-9_]*)|random\.([a-z][a-z0-9_]*))\}/g;

/** Keys the MCP part needs (${secret.KEY} in its headers or environment). */
export function keysFor(mcp: AppMcp | undefined): string[] {
  if (!mcp) return [];
  const texts =
    mcp.via === 'http' ? Object.values(mcp.headers) : [...Object.values(mcp.server.env), ...mcp.server.args];
  const out = new Set<string>();
  for (const t of texts)
    for (const m of t.matchAll(/\$\{secret\.([a-z][a-z0-9_]*)\}/g)) out.add(m[1] as string);
  return [...out];
}

/** The gateway's view of an app's tools (their rules; for a server in a box, how it starts). */
function gatewaySpec(mcp: AppMcp): McpSpec {
  return mcp.via === 'stdio'
    ? mcp.server
    : McpSpec.parse({ runtime: 'node', command: 'app', tools: mcp.tools, idleMinutes: mcp.idleMinutes });
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

interface Live {
  version: string;
  spec: AppSpec;
  /** The owner's door (the URL they open) and the app's own port behind it. */
  outer: number;
  inner: number;
  url: string;
  child?: ChildProcess;
  container?: string;
  guard?: Guard;
  lastUsed: number;
  timer?: NodeJS.Timeout;
  output: string;
  exited?: boolean;
}

/** The apps that run right now, started when used and stopped when idle. */
export class Apps implements ToolSource {
  private readonly live = new Map<string, Live>();
  private readonly starting = new Map<string, Promise<Live>>();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly library: Library,
    private readonly tools: LibraryTools,
    readonly containers: ContainerTool = new ContainerTool(),
  ) {}

  private get state() {
    return this.log.state;
  }

  /** apps/<id>: its data, its backups, its log. */
  home = (id: string) => join(paths().home, 'apps', id.replace(/[^a-z0-9.-]/g, ''));
  dataDir = (id: string) => join(this.home(id), 'data');

  private secrets(id: string): Record<string, string> {
    return readSecret<Record<string, string>>(librarySecretId(id)) ?? {};
  }

  /** Values made once for the app (its own secret keys), kept with its data. */
  private randoms(id: string, names: string[]): Record<string, string> {
    const file = join(this.dataDir(id), '.offivelle-keys.json');
    let have: Record<string, string> = {};
    try {
      have = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
    } catch {
      have = {};
    }
    let changed = false;
    for (const n of names)
      if (!have[n]) {
        have[n] = randomBytes(32).toString('hex');
        changed = true;
      }
    if (changed) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(have), { mode: 0o600 });
    }
    return have;
  }

  /** Fill in ${…} for one start. */
  private filler(item: InstalledItem, manifest: LibraryManifest, live: { inner: number; url: string }) {
    const secrets = this.secrets(item.id);
    const data = this.dataDir(item.id);
    let randoms: Record<string, string> | undefined;
    return (s: string, allowSecrets: boolean): string =>
      s.replace(PLACEHOLDER, (_m, name: string, opt?: string, sec?: string, rnd?: string) => {
        if (opt) {
          const v = item.settings.options[opt] ?? manifest.options.find((o) => o.key === opt)?.default;
          return v === undefined ? '' : String(v);
        }
        if (sec || rnd) {
          if (!allowSecrets)
            throw new HttpError(
              400,
              'keys can only go in its environment or settings files, not its arguments',
            );
          if (sec) return secrets[sec] ?? '';
          randoms ??= this.randoms(
            item.id,
            [...JSON.stringify(manifest.spec).matchAll(/\$\{random\.([a-z][a-z0-9_]*)\}/g)].map(
              (m) => m[1] as string,
            ),
          );
          return randoms[rnd as string] ?? '';
        }
        if (name === 'port') return String(live.inner);
        if (name === 'url') return live.url;
        return data;
      });
  }

  // ── Starting and stopping ──────────────────────────────────────────────────

  private installed(id: string) {
    const item = this.state.installed[id];
    if (item?.kind !== 'app') throw new HttpError(404, `“${id}” isn't an installed app`);
    const got = this.library.installedFiles(id);
    if (!got) throw new HttpError(409, `${item.name} isn't ready`);
    return { item, manifest: got.manifest, dir: got.dir };
  }

  /** The app started (or already running), and its address. */
  async start(id: string): Promise<Live> {
    const { item, manifest, dir } = this.installed(id);
    return this.startWith(item, manifest, dir);
  }

  /** The owner opens it: start it, and the address for their window. */
  async open(id: string): Promise<OpenedApp> {
    const live = await this.start(id);
    const item = this.state.installed[id] as InstalledItem;
    return { url: `${live.url}${live.spec.open}`, name: item.name, internet: item.settings.network };
  }

  isRunning(id: string): boolean {
    return this.live.has(id);
  }

  /** Someone used it just now (its page, or an agent's call). */
  used(id: string): void {
    const live = this.live.get(id);
    if (live) live.lastUsed = Date.now();
  }

  /**
   * Its door stays at the same address (bookmarks, the app's own links); the app's own port
   * behind it is new on every start (nothing should come to depend on it).
   */
  private async ports(id: string): Promise<{ outer: number; inner: number }> {
    const file = join(this.home(id), 'ports.json');
    let saved: { outer?: number } = {};
    try {
      saved = JSON.parse(readFileSync(file, 'utf8')) as typeof saved;
    } catch {
      saved = {};
    }
    const keep = !!saved.outer && !RESERVED(saved.outer) && (await portFree(saved.outer));
    const outer = keep ? (saved.outer as number) : await freePort();
    const inner = await freePort([outer]);
    mkdirSync(this.home(id), { recursive: true });
    writeFileSync(file, JSON.stringify({ outer, inner }));
    return { outer, inner };
  }

  async startWith(item: InstalledItem, manifest: LibraryManifest, dir: string): Promise<Live> {
    const id = item.id;
    const running = this.live.get(id);
    if (running && running.version === item.version && !running.exited) {
      this.used(id);
      return running;
    }
    const pending = this.starting.get(id);
    if (pending) return pending;
    const job = (async () => {
      if (running) await this.stop(id);
      const spec = AppSpec.parse(manifest.spec);
      this.reapStale(id);
      const { outer, inner } = await this.ports(id);
      const live: Live = {
        version: item.version,
        spec,
        outer,
        inner,
        url: `http://127.0.0.1:${outer}`,
        lastUsed: Date.now(),
        output: '',
      };
      mkdirSync(join(this.dataDir(id), '.tmp'), { recursive: true });
      try {
        if (spec.runs === 'native') await this.runNative(item, manifest, spec, dir, live);
        else await this.runContainer(item, manifest, spec, live);
        await this.waitReady(spec, live);
        live.guard = await startGuard({ port: outer, target: inner, used: () => this.used(id) });
        if (spec.keep) await this.restore(id, spec, live);
      } catch (err) {
        await this.halt(id, live);
        const tail = live.output.trim().split('\n').slice(-3).join(' ').slice(0, 300);
        const msg =
          err instanceof HttpError ? err.message : `${item.name} didn't start: ${(err as Error).message}`;
        throw new HttpError(
          err instanceof HttpError ? err.status : 502,
          `${msg.slice(0, 300)}${tail ? ` (${tail})` : ''}`,
        );
      }
      this.live.set(id, live);
      const idleMs = Number(process.env.OFFIVELLE_APP_IDLE_MS) || spec.idleMinutes * 60_000;
      live.timer = setInterval(
        () => this.idleCheck(id, live, idleMs),
        Math.min(30_000, Math.max(50, idleMs / 4)),
      );
      live.timer.unref();
      return live;
    })();
    this.starting.set(id, job);
    job.then(
      () => this.starting.delete(id),
      () => this.starting.delete(id),
    );
    return job;
  }

  private idleCheck(id: string, live: Live, idleMs: number) {
    if (this.live.get(id) !== live) return;
    // An open window (a live connection, a long request) counts as use.
    if ((live.guard?.active() ?? 0) > 0) live.lastUsed = Date.now();
    if (Date.now() - live.lastUsed >= idleMs) void this.stop(id).catch(() => undefined);
  }

  /** The program in its box, serving its page on its own port of 127.0.0.1 only. */
  private async runNative(
    item: InstalledItem,
    manifest: LibraryManifest,
    spec: AppSpec,
    dir: string,
    live: Live,
  ): Promise<void> {
    const n = spec.native as NonNullable<AppSpec['native']>;
    const data = this.dataDir(item.id);
    const fill = this.filler(item, manifest, live);
    for (const c of n.config) {
      const file = inside(data, c.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, fill(c.text, true), { mode: 0o600 });
    }
    const args = n.args.map((a) => fill(a, false));
    const read = [dir];
    let argv: string[];
    let runtimeEnv: Record<string, string> = {};
    if (n.runtime === 'node') {
      const node = await nodeRuntime();
      argv = [node.command, nodeEntry(dir, n), ...args];
      runtimeEnv = node.env;
      read.push(...runtimeReadDirs(node));
    } else {
      argv = [programPath(dir, n), ...args];
    }
    const boxed = boxTool(argv, { read, write: [data], internet: item.settings.network, serve: live.inner });
    if (!boxed)
      throw new HttpError(
        503,
        `${noBoxReason()} Apps from the Library run only inside it, so they are not available here.`,
      );
    const env = boxEnv(
      {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        HOME: data,
        TMPDIR: join(data, '.tmp'),
        XDG_CACHE_HOME: join(data, '.cache'),
        XDG_CONFIG_HOME: join(data, '.config'),
        XDG_DATA_HOME: join(data, '.local', 'share'),
        LANG: process.env.LANG || 'en_US.UTF-8',
        ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
        ...runtimeEnv,
      },
      Object.fromEntries(Object.entries(n.env).map(([k, v]) => [k, fill(v, true)])),
    );
    const child = spawn(boxed[0] as string, boxed.slice(1), {
      cwd: data,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    live.child = child;
    if (child.pid) writeFileSync(join(this.home(item.id), 'app.pid'), String(child.pid));
    const logFile = join(this.home(item.id), 'app.log');
    const out = (d: Buffer) => {
      live.output = (live.output + d.toString('utf8')).slice(-4000);
      appendLog(logFile, d);
    };
    child.stdout?.on('data', out);
    child.stderr?.on('data', out);
    child.on('exit', () => {
      live.exited = true;
      rmSync(join(this.home(item.id), 'app.pid'), { force: true });
      // It stopped by itself (a crash): everything that hangs on it goes too.
      if (this.live.get(item.id) === live) void this.stop(item.id).catch(() => undefined);
    });
    child.on('error', (err) => {
      live.exited = true;
      live.output += `\n${err.message}`;
    });
  }

  /** A program left over from a daemon that didn't stop cleanly (only if it is this app's). */
  private reapStale(id: string) {
    const file = join(this.home(id), 'app.pid');
    if (!existsSync(file)) return;
    try {
      const pid = Number(readFileSync(file, 'utf8'));
      const cmd = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
      const installed = join(paths().home, 'library', 'items', id);
      if (cmd.includes(installed) || cmd.includes(this.dataDir(id))) process.kill(pid, 'SIGKILL');
    } catch {
      // not running
    }
    rmSync(file, { force: true });
  }

  /** The app's image in its own Linux machine (Apple's container tool), port on 127.0.0.1 only. */
  private async runContainer(
    item: InstalledItem,
    manifest: LibraryManifest,
    spec: AppSpec,
    live: Live,
  ): Promise<void> {
    const c = spec.container as NonNullable<AppSpec['container']>;
    const ref = imageRef(manifest);
    await this.containers.ensureRunning();
    const name = containerName(item.id);
    await this.containers.run(['delete', '--force', name], 60_000).catch(() => undefined);
    const fill = this.filler(item, manifest, live);
    const data = this.dataDir(item.id);
    // Its settings go in a file only it reads (keys never show in the list of running programs).
    const envFile = join(this.home(item.id), 'run.env');
    writeFileSync(
      envFile,
      Object.entries(c.env)
        .map(([k, v]) => `${k}=${fill(v, true).replace(/\n/g, ' ')}`)
        .join('\n'),
      { mode: 0o600 },
    );
    const volumes = c.volumes.flatMap((v) => {
      const host = join(data, v.name);
      mkdirSync(host, { recursive: true });
      return ['--volume', `${host}:${v.target}`];
    });
    const network = item.settings.network ? [] : ['--network', await this.offline()];
    try {
      await this.containers.run(
        [
          'run',
          '--detach',
          '--rm',
          '--name',
          name,
          '--publish',
          `127.0.0.1:${live.inner}:${c.port}`,
          ...volumes,
          '--memory',
          c.memory,
          '--cpus',
          String(c.cpus),
          '--env-file',
          envFile,
          ...network,
          ref,
          ...c.args.map((a) => fill(a, false)),
        ],
        600_000,
      );
    } finally {
      rmSync(envFile, { force: true });
    }
    live.container = name;
  }

  /** A network with no way out (host only), for apps the owner keeps off the internet. */
  private async offline(): Promise<string> {
    const name = 'offivelle-offline';
    try {
      await this.containers.run(['network', 'inspect', name], 30_000);
    } catch {
      await this.containers.run(['network', 'create', '--internal', name], 60_000);
    }
    return name;
  }

  private async waitReady(spec: AppSpec, live: Live): Promise<void> {
    const until = Date.now() + spec.startSeconds * 1000;
    const url = `http://127.0.0.1:${live.inner}${spec.health}`;
    while (Date.now() < until) {
      if (live.exited) throw new Error('it stopped while starting');
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' });
        await res.arrayBuffer().catch(() => undefined);
        if (res.status < 500) return;
      } catch {
        // not yet
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`it didn't answer within ${spec.startSeconds} seconds`);
  }

  /** Stop it now (its tools for agents go with it). It starts again when used. */
  async stop(id: string): Promise<void> {
    const live = this.live.get(id);
    this.live.delete(id);
    await this.tools.stop(id).catch(() => undefined);
    if (!live) return;
    if (live.timer) clearInterval(live.timer);
    if (live.spec.keep && !live.exited) await this.save(id, live.spec, live).catch(() => undefined);
    await this.halt(id, live);
  }

  private async halt(id: string, live: Live): Promise<void> {
    await live.guard?.close().catch(() => undefined);
    const child = live.child;
    if (child && !live.exited && child.exitCode === null) {
      const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGTERM');
      const t = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await gone;
      clearTimeout(t);
    }
    if (live.container) {
      await this.containers.run(['stop', live.container], 60_000).catch(() => undefined);
      await this.containers.run(['delete', '--force', live.container], 60_000).catch(() => undefined);
    }
    rmSync(join(this.home(id), 'app.pid'), { force: true });
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  /** An app that keeps its work in memory: saved when it stops… */
  private async save(id: string, spec: AppSpec, live: Live) {
    if (!spec.keep) return;
    const res = await fetch(`http://127.0.0.1:${live.inner}${spec.keep.get}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return;
    const text = await res.text();
    const file = join(this.dataDir(id), 'saved-state.json');
    writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  /** …and given back when it starts. */
  private async restore(id: string, spec: AppSpec, live: Live) {
    const file = join(this.dataDir(id), 'saved-state.json');
    if (!spec.keep || !existsSync(file)) return;
    await fetch(`http://127.0.0.1:${live.inner}${spec.keep.put}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: readFileSync(file, 'utf8'),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  }

  /** Is it working? (A stopped app is fine: it starts when opened.) */
  async health(id: string): Promise<{ ok: boolean; detail?: string }> {
    const item = this.state.installed[id];
    if (!item) throw new HttpError(404, `“${id}” isn't installed`);
    const live = this.live.get(id);
    if (!live) {
      const spec = this.library.installedFiles(id)?.manifest.spec;
      if (AppSpec.safeParse(spec).data?.runs === 'container' && !this.containers.installed())
        return { ok: false, detail: `${NEEDS_TOOL}.` };
      return { ok: item.status === 'ready', detail: 'Stopped — it starts when you open it' };
    }
    try {
      const res = await fetch(`http://127.0.0.1:${live.inner}${live.spec.health}`, {
        signal: AbortSignal.timeout(5000),
        redirect: 'manual',
      });
      return res.status < 500
        ? { ok: true, detail: `Running at ${live.url}` }
        : { ok: false, detail: `It answered ${res.status}` };
    } catch (err) {
      return { ok: false, detail: (err as Error).message.slice(0, 200) };
    }
  }

  /** Before an update: a copy of its data (the newest three are kept). */
  backup(id: string, fromVersion: string): string | null {
    const data = this.dataDir(id);
    if (!existsSync(data) || !readdirSync(data).some((f) => f !== '.tmp')) return null;
    const root = join(this.home(id), 'backups');
    const dest = join(root, `${fromVersion.replace(/[^\w.-]/g, '')}-${stamp()}`);
    mkdirSync(root, { recursive: true });
    cpSync(data, dest, {
      recursive: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      // A clone on APFS (instant, no extra space until something changes).
      mode: constants.COPYFILE_FICLONE,
      filter: (src) => !src.startsWith(join(data, '.tmp')),
    });
    const all = readdirSync(root)
      .map((name) => ({ name, at: statSync(join(root, name)).mtimeMs }))
      .sort((a, b) => b.at - a.at);
    for (const old of all.slice(3)) removeTree(join(root, old.name));
    return dest;
  }

  /** An update that didn't start: its data goes back to how it was before (the backup stays). */
  restoreBackup(id: string, backup: string): void {
    const data = this.dataDir(id);
    removeTree(data);
    cpSync(backup, data, {
      recursive: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    });
  }

  // ── Agents: the app's own tools, through the gateway ──────────────────────

  spec(manifest: LibraryManifest): McpSpec | null {
    const s = AppSpec.safeParse(manifest.spec);
    return s.success && s.data.mcp ? gatewaySpec(s.data.mcp) : null;
  }

  async prepare(
    item: InstalledItem,
    manifest: LibraryManifest,
    _spec: McpSpec,
    dir: string,
  ): Promise<{ spec: McpSpec; ports: number[] } | { transport: StreamableHTTPClientTransport }> {
    const app = AppSpec.parse(manifest.spec);
    const mcp = app.mcp;
    if (!mcp) throw new HttpError(404, `${item.name} has no tools for agents`);
    const missing = keysFor(mcp).filter((k) => !this.secrets(item.id)[k]);
    if (missing.length) throw new HttpError(409, keyMissing(item, manifest, app));
    const live = await this.startWith(item, manifest, dir);
    const inner = `http://127.0.0.1:${live.inner}`;
    if (mcp.via === 'http') {
      const secrets = this.secrets(item.id);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(mcp.headers))
        headers[k] = v.replace(/\$\{secret\.([a-z][a-z0-9_]*)\}/g, (_m, key: string) => secrets[key] ?? '');
      return {
        transport: new StreamableHTTPClientTransport(new URL(`${inner}${mcp.path}`), {
          requestInit: { headers },
        }),
      };
    }
    // The server may reach only the app's own port, at its own address.
    const sub = (s: string) => s.replaceAll('${app.url}', inner);
    const server: McpSpec = {
      ...mcp.server,
      args: mcp.server.args.map(sub),
      env: Object.fromEntries(Object.entries(mcp.server.env).map(([k, v]) => [k, sub(v)])),
    };
    return { spec: server, ports: [live.inner] };
  }

  /** Do agents have what they need (its key, when it uses one)? */
  keysReady(id: string, manifest: LibraryManifest): boolean {
    const s = AppSpec.safeParse(manifest.spec);
    if (!s.success || !s.data.mcp) return false;
    const have = this.secrets(id);
    return keysFor(s.data.mcp).every((k) => !!have[k]);
  }

  /** Record its tools now (after the owner added its key): their fingerprints, as with any tool. */
  async recordTools(id: string): Promise<string[]> {
    const { item, manifest, dir } = this.installed(id);
    const app = AppSpec.parse(manifest.spec);
    if (!app.mcp) throw new HttpError(404, `${item.name} has no tools for agents`);
    const list = await this.tools.recordInstall(item, manifest, gatewaySpec(app.mcp), dir);
    const names = list.map((t) => t.name);
    const latest = this.state.installed[id];
    if (latest) this.saveItem({ ...latest, made: { ...latest.made, tools: names } });
    return names;
  }

  private saveItem(item: InstalledItem) {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        data: { change: { op: 'library.upsert', item: { ...item, updatedAt: Date.now() } } },
      }),
    );
  }
}

/** What the owner reads when agents can't use the app yet. */
function keyMissing(item: InstalledItem, manifest: LibraryManifest, app: AppSpec): string {
  const labels = keysFor(app.mcp)
    .map((k) => manifest.options.find((o) => o.key === k)?.label ?? k)
    .join(', ');
  return `Agents can use ${item.name} once you add its key (${labels})${app.keyHelp ? `: ${app.keyHelp}` : ''}`;
}

/** The exact image: its name and digest (never a tag that can move). */
function imageRef(manifest: LibraryManifest): string {
  const src = manifest.source;
  if (src.type !== 'oci')
    throw new HttpError(
      400,
      'an app that runs in a container must name its image by digest (an "oci" source)',
    );
  if (src.image.includes('@'))
    throw new HttpError(400, 'give the image name without a digest; the digest goes in its own field');
  return `${src.image}@${src.digest}`;
}

/** (Another world on this computer has its own containers: its id goes into the name.) */
const containerName = (id: string) => worldScoped('offivelle', id.replace(/[^a-z0-9-]/g, '-')).slice(0, 60);

function nodeEntry(dir: string, n: NonNullable<AppSpec['native']>): string {
  const file = n.package
    ? inside(dir, join('node_modules', n.package, n.entry as string))
    : inside(dir, n.entry as string);
  if (!existsSync(file)) throw new Error(`${n.package ?? 'it'} has no ${n.entry}`);
  return file;
}

function programPath(dir: string, n: NonNullable<AppSpec['native']>): string {
  const file = inside(dir, join('bin', n.program as string));
  if (!existsSync(file)) throw new Error(`its program ${n.program} wasn't installed`);
  return file;
}

/** A release download: unpack it (archives) or put it in place, as a program that can run. */
function installProgram(dir: string, n: NonNullable<AppSpec['native']>): void {
  const program = n.program as string;
  const bin = join(dir, 'bin');
  const download = readdirSync(dir).find((f) => f !== 'bin' && statSync(join(dir, f)).isFile());
  if (!download) throw new Error('its download is missing');
  rmSync(bin, { recursive: true, force: true });
  mkdirSync(bin, { recursive: true });
  if (/\.(tar\.gz|tgz|tar\.xz|txz|zip)$/i.test(download)) {
    const out = join(dir, '.unpacked');
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out);
    // The system tar refuses absolute paths and "..".
    execFileSync(TAR, ['-xf', join(dir, download), '-C', out, '--no-same-owner'], {
      stdio: 'pipe',
      timeout: 300_000,
    });
    const found = findFile(out, program);
    if (!found) throw new Error(`the download has no ${program}`);
    renameSync(found, join(bin, program));
    rmSync(out, { recursive: true, force: true });
    rmSync(join(dir, download), { force: true });
  } else {
    renameSync(join(dir, download), join(bin, program));
  }
  chmodSync(join(bin, program), 0o755);
}

function findFile(root: string, name: string): string | undefined {
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, e.name);
    if (e.isFile() && e.name === name) return p;
    if (e.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    }
  }
  return undefined;
}

function appendLog(file: string, d: Buffer) {
  try {
    if (existsSync(file) && statSync(file).size > 1024 * 1024) renameSync(file, `${file}.1`);
    appendFileSync(file, d, { mode: 0o600 });
  } catch {
    // the log is best effort
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The "Apps with a window" kind of Library item. */
export function appHandler(apps: Apps, tools: LibraryTools): LibraryHandler<AppSpec> {
  return {
    kind: 'app',
    spec: AppSpec,

    plan(spec, { dir, manifest }) {
      const steps: string[] = [];
      const warnings: string[] = [];
      if (spec.runs === 'native') {
        const n = spec.native as NonNullable<AppSpec['native']>;
        if (n.runtime === 'node') {
          const locked = existsSync(join(dir, 'package-lock.json'));
          if (!locked && n.package)
            throw new HttpError(400, 'a Node app needs a package-lock.json that pins every part');
          const lock: Lockfile = locked ? readLock(dir) : { lockfileVersion: 3, packages: {} };
          const { packages, scripts, problems } = lockSummary(lock);
          if (problems.length)
            throw new HttpError(400, `its lockfile can't be installed safely: ${problems[0]}`);
          if (n.package && !lock.packages[`node_modules/${n.package}`])
            throw new HttpError(400, `its lockfile doesn't include ${n.package}`);
          steps.push(
            n.package
              ? `Installs ${n.package} and ${plural(Math.max(0, packages.length - 1), 'part')} it needs from npm, each checked against its pinned fingerprint`
              : `Uses its own checked files${packages.length ? ` and ${plural(packages.length, 'part')} from npm, each checked against its pinned fingerprint` : ''}`,
            'Runs on the Node built into Offivelle Bots — nothing for you to install',
          );
          if (scripts.length)
            warnings.push(
              `${plural(scripts.length, 'part')} normally run${scripts.length === 1 ? 's' : ''} code while installing (${scripts.slice(0, 3).join(', ')}${scripts.length > 3 ? '…' : ''}). Offivelle Bots never runs it.`,
            );
        } else {
          if (manifest.source.type !== 'release')
            throw new HttpError(400, 'a program needs its official release download (with its sha256)');
          steps.push(
            here(
              `Downloads ${manifest.name} ${manifest.version} from its official release for your Mac, checked against its pinned fingerprint`,
            ),
          );
        }
        steps.push(
          here(
            `Runs in a box: it changes only its own folder, can't see your logins or other files, and serves its page only on this Mac (127.0.0.1)${manifest.permissions.network ? '' : ', with no internet'}`,
          ),
        );
      } else {
        const c = spec.container as NonNullable<AppSpec['container']>;
        const ref = imageRef(manifest);
        if (!apps.containers.supported()) {
          warnings.push(
            'Bigger apps need a Mac with Apple silicon and macOS 26 or later — this one can’t run here.',
          );
        } else if (!apps.containers.installed()) {
          steps.push(NEEDS_TOOL);
          warnings.push(
            `${NEEDS_TOOL}. Offivelle Bots checks Apple's signature first; macOS itself asks for the password.`,
          );
        }
        steps.push(
          `Downloads its image ${ref.split('@')[0]} at one exact version (fingerprint ${ref.split('@')[1]?.slice(0, 19)}…) — never a newer one by surprise`,
          here(
            `Runs it in its own small Linux machine (up to ${c.memory.replace(/G$/, ' GB').replace(/M$/, ' MB')} of memory), its page only on this Mac (127.0.0.1)${manifest.permissions.network ? '' : ', with no internet'}`,
          ),
        );
      }
      steps.push(
        `Opens in its own window. It runs only while you or an agent use it, and stops after ${spec.idleMinutes} minutes nobody did`,
        "Other websites can't reach it, and it never sees your Offivelle Bots sign-in",
        'Keeps its data in its own folder, backed up before every update. Removing it keeps your data unless you say delete',
      );
      if (spec.mcp?.via === 'stdio' && spec.mcp.server.runtime === 'python')
        throw new HttpError(400, "an app's tools on Python aren't supported yet");
      if (spec.mcp) {
        const keys = keysFor(spec.mcp);
        steps.push(
          keys.length
            ? `Agents use it only through its own tools, with a limited account you make for them${spec.keyHelp ? ` (${spec.keyHelp})` : ''}. Your rules apply to every call, and every use is logged`
            : 'Agents use it only through its own tools. Your rules apply to every call, and every use is logged',
        );
      } else steps.push('Agents can’t use it — it is for you, in its window');
      if (manifest.permissions.network)
        warnings.push(
          'It uses the internet: what you or agents put in it can leave this computer. You can turn the internet off in its settings.',
        );
      return { steps, warnings };
    },

    async install(spec, { dir, manifest, item }) {
      await apps.stop(item.id);
      // An update: a copy of its data first (put back if the new version doesn't start).
      const backup = item.previous ? apps.backup(item.id, item.previous.version) : null;
      mkdirSync(apps.dataDir(item.id), { recursive: true });
      // Node parts it pins (a Node app, or the small server its tools run on).
      if (existsSync(join(dir, 'package-lock.json'))) await installLock(dir);
      if (spec.runs === 'native') {
        const n = spec.native as NonNullable<AppSpec['native']>;
        if (n.runtime === 'node') nodeEntry(dir, n);
        else installProgram(dir, n);
      } else {
        await apps.containers.ensureRunning();
        await apps.containers.run(['image', 'pull', imageRef(manifest)], 1_800_000);
      }
      const made: Record<string, string[]> = { app: [item.id] };
      try {
        // A first start: it must open; with its tools for agents, they are recorded (fingerprints).
        if (spec.mcp && apps.keysReady(item.id, manifest)) {
          const list = await tools.recordInstall(item, manifest, gatewaySpec(spec.mcp), dir);
          made.tools = list.map((t) => t.name);
        } else if (spec.runs === 'native') {
          await apps.startWith(item, manifest, dir);
        }
      } catch (err) {
        await apps.stop(item.id);
        if (backup) apps.restoreBackup(item.id, backup);
        throw err;
      }
      await apps.stop(item.id);
      return { made };
    },

    async uninstall(item, { deleteData }) {
      await apps.stop(item.id);
      tools.forget(item.id);
      removeSecret(librarySecretId(item.id));
      const got = apps.dataDir(item.id);
      // The image goes (it is downloaded again if it comes back); the data only if asked.
      const manifest = (() => {
        try {
          return JSON.parse(
            readFileSync(join(paths().home, 'library', 'items', item.id, 'manifest.json'), 'utf8'),
          ) as LibraryManifest;
        } catch {
          return undefined;
        }
      })();
      if (manifest?.source.type === 'oci' && apps.containers.installed())
        await apps.containers.run(['image', 'delete', imageRef(manifest)], 120_000).catch(() => undefined);
      if (deleteData) {
        removeTree(apps.home(item.id));
        removeTree(tools.dataDir(item.id));
        return { kept: [] };
      }
      for (const f of ['ports.json', 'app.pid', 'run.env'])
        rmSync(join(apps.home(item.id), f), { force: true });
      const hasData = existsSync(got) && readdirSync(got).some((f) => f !== '.tmp');
      return {
        kept: hasData
          ? [
              `Its data stays in ${got} — install it again to pick up where you left off, or remove it with its data`,
            ]
          : [],
      };
    },

    start: (item) => apps.start(item.id).then(() => undefined),
    stop: (item) => apps.stop(item.id),
    health: (item) => apps.health(item.id),
  };
}
