import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { InMemoryTransport, type JSONRPCMessage, type Transport } from '@modelcontextprotocol/client';
import type { InstalledItem, LibraryManifest } from '@offivelle/protocol';
import { z } from 'zod';
import { noBoxReason, sandboxKind } from '../automations/sandbox.ts';
import { HttpError } from '../company.ts';
import type { CallResult } from '../connectors/driver.ts';
import { removeSecret } from '../connectors/store.ts';
import { boxEnv, boxTool, safeEnvName } from './box.ts';
import { sha256File } from './fetch.ts';
import { type Library, type LibraryHandler, librarySecretId } from './manager.ts';
import { entryFile, fill, installPython, lockFromTarball, McpSpec, npmTarball, rootPackage } from './mcp.ts';
import { installLock, lockSummary, readLock, TAR } from './npm-lock.ts';
import { nodeRuntime, PYTHON_VERSION, runtimeReadDirs } from './runtimes.ts';
import type { LibraryTools, ToolSource } from './tools.ts';

const run = promisify(execFile);

/**
 * "Programs": command-line programs installed from the Library, for agents to run.
 *
 * A program is a stranger's code, so it runs only in a closed box (box.ts), never outside one:
 * - it reads and changes only the working folder of the agent that runs it (and its own data
 *   folder, and folders the owner picked); never the owner's other files, never logins;
 * - no internet unless the owner allows it;
 * - there is no shell: the agent gives a list of arguments, and nothing interprets them;
 * - the first run asks the owner. "Always allow" lets it run by itself afterwards, for exactly
 *   the file that was installed: the program's file is checked against its fingerprint before
 *   every run, and an update asks again (manager.ts drops the "always" on a new version);
 * - on a computer with no sandbox it does not install and does not run.
 * Agents reach it through the same gateway as installed tools (tools.ts), as one action named
 * "run": who may use it, which brains, the activity log and the kill switch all apply.
 */

const envName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]{0,63}$/)
  // Not the ones that would run its code before its box exists (box.ts).
  .refine(safeEnvName, 'this variable changes how programs are loaded or found, so an item may not set it');

export const CliSpec = z.object({
  /**
   * What it runs on: Node (an npm package), Python (a PyPI package), or nothing ("binary":
   * a ready-made program from a release download, or a file of the item itself).
   */
  runtime: z.enum(['node', 'python', 'binary']),
  /** Its name: the package's command (npm "bin", Python console script), or what to call a binary. */
  command: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/),
  package: z.object({ name: z.string().max(214), version: z.string().max(60) }).optional(),
  python: z
    .string()
    .regex(/^3\.1[0-4]$/)
    .default(PYTHON_VERSION),
  /** Binary: where the program is inside the download once unpacked (or inside the item's files). */
  path: z
    .string()
    .max(300)
    .regex(/^[^/\\][^\\]*$/)
    .refine((p) => !p.split('/').includes('..'), 'stays inside the download')
    .optional(),
  /** How to use it, for the agents (the most useful arguments, with an example). */
  usage: z.string().max(1500).default(''),
  /** Arguments always given first; may use ${data} and ${option.KEY}. */
  args: z.array(z.string().max(500)).max(40).default([]),
  /** Its environment; values may also use ${secret.KEY}. */
  env: z.record(envName, z.string().max(2000)).default({}),
  /** Folder options, and whether it may change them or only read them (default: change). */
  folders: z.record(z.string(), z.enum(['read', 'write'])).default({}),
  /** The longest one run may take. */
  timeoutSeconds: z.number().int().min(5).max(600).default(120),
  /**
   * The publisher's reviewed word that it only reads (counts for signed items only): it then
   * runs without asking.
   */
  readOnly: z.boolean().optional(),
});
export type CliSpec = z.infer<typeof CliSpec>;

/** What an agent gives for one run. */
const RunInput = z.object({
  args: z.array(z.string().max(8000)).max(200).default([]),
  cwd: z.string().max(400).optional(),
  stdin: z.string().max(1_000_000).optional(),
});

/** The program's fingerprint, taken when it was installed. */
interface Seal {
  /** The program's file, inside the item's folder. */
  entry: string;
  /** That file's contents. */
  sha256: string;
  /** Every file of the item: names, sizes and times (a quick check before each run). */
  tree: string;
  /** Every file's contents (the full check, on "Check now"). */
  full: string;
}

const MAX_OUT = 60_000;
const MAX_ERR = 12_000;
const MAX_AT_ONCE = 4;
const ARCHIVE = /\.(tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tar|zip)$/i;

/** The parts of a program's spec that are filled in like a tool's (arguments, environment, folders). */
const asTool = (spec: CliSpec): McpSpec =>
  McpSpec.parse({
    runtime: spec.runtime === 'python' ? 'python' : 'node',
    command: spec.command,
    ...(spec.package ? { package: spec.package } : {}),
    python: spec.python,
    args: spec.args,
    env: spec.env,
    folders: spec.folders,
    // The publisher's word that it only reads; the gateway counts it for signed items only.
    tools: { run: spec.readOnly ? { readOnly: true } : {} },
  });

const noBox = () =>
  `${noBoxReason()} Programs from the Library run only inside it, so they are not available here.`;

/** Every file and link under a folder (node_modules too); links are named, never followed. */
function everything(root: string, sub = ''): Array<{ rel: string; link?: string; size: number; at: number }> {
  const out: Array<{ rel: string; link?: string; size: number; at: number }> = [];
  for (const e of readdirSync(join(root, sub), { withFileTypes: true })) {
    const rel = sub ? join(sub, e.name) : e.name;
    if (e.isSymbolicLink()) out.push({ rel, link: readlinkSync(join(root, rel)), size: 0, at: 0 });
    else if (e.isDirectory()) out.push(...everything(root, rel));
    else if (e.isFile()) {
      const s = statSync(join(root, rel));
      out.push({ rel, size: s.size, at: Math.round(s.mtimeMs) });
    }
  }
  return out;
}

const sorted = (dir: string) => everything(dir).sort((a, b) => (a.rel < b.rel ? -1 : 1));

/** Names, sizes and times of every file: quick, for before each run. */
function treeMark(dir: string): string {
  const h = createHash('sha256');
  for (const f of sorted(dir)) h.update(`${f.rel}\0${f.link ?? ''}\0${f.size}\0${f.at}\n`);
  return h.digest('hex');
}

/** The contents of every file: the full check. */
function fullMark(dir: string): string {
  const h = createHash('sha256');
  for (const f of sorted(dir))
    h.update(`${f.rel}\0${f.link !== undefined ? `-> ${f.link}` : sha256File(join(dir, f.rel))}\n`);
  return h.digest('hex');
}

/** What the box keeps a program from, in words that are true on this computer. */
const boxWords = () =>
  sandboxKind() === 'macos'
    ? ". It can't see your logins or your other files"
    : ". It can't change anything else on this computer, and it can't see your logins";

/** Is `p` the folder `root` or inside it (after following links)? */
function inside(root: string, p: string): boolean {
  const r = realpathSync(root);
  const q = realpathSync(p);
  return q === r || q.startsWith(r + sep);
}

/** Text as the agent gets it: the start, and how much was cut. */
function capped(chunks: Buffer[], total: number, max: number): string {
  const text = Buffer.concat(chunks).toString('utf8').slice(0, max);
  return total > max ? `${text}\n… (cut: ${total - max} more characters)` : text;
}

export class Programs implements ToolSource {
  /** The gateway tells the program's action which agent is calling (it runs in that agent's folder). */
  readonly caller = true;
  private running = 0;

  constructor(
    private readonly library: Library,
    /** Where an agent works (its own folder, or its project's work folder). */
    private readonly workdir: (agentId: string) => string | undefined,
    private readonly dataDir: (id: string) => string,
  ) {}

  private sealPath = (dir: string) => join(dir, '..', 'seal.json');

  // ── As a source of tools for the gateway ──────────────────────────────────

  spec(manifest: LibraryManifest): McpSpec | null {
    const spec = CliSpec.safeParse(manifest.spec);
    return spec.success ? asTool(spec.data) : null;
  }

  callTimeoutMs(manifest: LibraryManifest): number {
    const spec = CliSpec.safeParse(manifest.spec);
    return ((spec.success ? spec.data.timeoutSeconds : 120) + 20) * 1000;
  }

  /** The one action agents see, as the gateway records it (its words are the owner's to review). */
  describe(manifest: LibraryManifest, spec: CliSpec) {
    return {
      name: 'run',
      title: `Run ${spec.command}`,
      description: [
        `Runs the program “${spec.command}” (${manifest.name}: ${manifest.summary})`,
        spec.usage ? `\n${spec.usage}` : '',
        '\nIt runs in a closed box, in your working folder: it can change only the files there.',
        ' Give the arguments as a list, one item each. There is no shell: pipes, redirects (> file) and wildcards (*.txt) are not understood, so name each file.',
        ' You get back what it printed and its exit code.',
      ].join(''),
      inputSchema: {
        type: 'object',
        properties: {
          args: {
            type: 'array',
            items: { type: 'string' },
            description: 'The arguments, one item each, e.g. ["--version"].',
          },
          cwd: {
            type: 'string',
            description: 'A folder inside your working folder to run it in (optional).',
          },
          stdin: { type: 'string', description: 'Text to give it as its input (optional).' },
        },
        required: ['args'],
      },
      // (Nothing here depends on the owner's settings: a change in these words pauses the action.)
      annotations: { readOnlyHint: spec.readOnly === true },
    };
  }

  /**
   * The gateway talks to every item the same way; a program answers in this process: it lists
   * its one action, and a call runs the program in its box.
   */
  async prepare(item: InstalledItem, manifest: LibraryManifest): Promise<{ transport: Transport }> {
    const spec = CliSpec.parse(manifest.spec);
    const [mine, theirs] = InMemoryTransport.createLinkedPair();
    const answer = (id: string | number, result: unknown) =>
      void mine.send({ jsonrpc: '2.0', id, result } as JSONRPCMessage);
    mine.onmessage = (message) => {
      const m = message as {
        id?: string | number;
        method?: string;
        params?: {
          name?: string;
          arguments?: unknown;
          protocolVersion?: string;
          _meta?: { agent?: unknown };
        };
      };
      if (m.id === undefined || !m.method) return; // a notice: nothing to answer
      const id = m.id;
      switch (m.method) {
        case 'initialize':
          return answer(id, {
            protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: `program-${spec.command}`, version: manifest.version },
          });
        case 'ping':
          return answer(id, {});
        case 'tools/list':
          return answer(id, { tools: [this.describe(manifest, spec)] });
        case 'tools/call': {
          const agent = typeof m.params?._meta?.agent === 'string' ? m.params._meta.agent : undefined;
          const job =
            m.params?.name === 'run'
              ? this.run(item.id, m.params.arguments, agent)
              : Promise.reject(new HttpError(404, `it has no action “${m.params?.name}”`));
          job.then(
            (r) =>
              answer(id, {
                content: [{ type: 'text', text: r.text }],
                ...(r.isError ? { isError: true } : {}),
              }),
            (err: Error) => answer(id, { content: [{ type: 'text', text: err.message }], isError: true }),
          );
          return;
        }
        default:
          void mine.send({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `method not found: ${m.method}` },
          } as JSONRPCMessage);
      }
    };
    await mine.start();
    return { transport: theirs };
  }

  // ── The fingerprint ───────────────────────────────────────────────────────

  /** An installed program's checked files (when it is ready). */
  files = (id: string) => this.library.installedFiles(id);

  /** Taken once, right after installing. Says whether the program's file is a different one than before. */
  seal(dir: string, entry: string): { seal: Seal; changed: boolean } {
    let before: Seal | undefined;
    try {
      before = JSON.parse(readFileSync(this.sealPath(dir), 'utf8')) as Seal;
    } catch {
      before = undefined;
    }
    const seal: Seal = {
      entry: relative(dir, entry),
      sha256: sha256File(entry),
      tree: treeMark(dir),
      full: fullMark(dir),
    };
    writeFileSync(this.sealPath(dir), JSON.stringify(seal, null, 1), { mode: 0o600 });
    return { seal, changed: !!before && before.full !== seal.full };
  }

  /**
   * Is the program still exactly what was installed? Before every run: the program's own file
   * by its contents, every other file by name, size and time. `full` reads every file.
   */
  verify(dir: string, full = false): { ok: true; entry: string } | { ok: false; why: string } {
    let seal: Seal;
    try {
      seal = JSON.parse(readFileSync(this.sealPath(dir), 'utf8')) as Seal;
    } catch {
      return { ok: false, why: 'its fingerprint from installing is missing' };
    }
    const entry = join(dir, seal.entry);
    if (!existsSync(entry) || !inside(dir, entry)) return { ok: false, why: 'its program file is gone' };
    if (sha256File(entry) !== seal.sha256) return { ok: false, why: 'its program file was changed' };
    if (treeMark(dir) !== seal.tree) return { ok: false, why: 'one of its files was changed' };
    if (full && fullMark(dir) !== seal.full) return { ok: false, why: 'one of its files was changed' };
    return { ok: true, entry };
  }

  // ── Running ───────────────────────────────────────────────────────────────

  /** One run, in the box, in the calling agent's folder. */
  async run(id: string, input: unknown, agentId?: string): Promise<CallResult> {
    const item = this.library.installed(id);
    const got = this.library.installedFiles(id);
    if (!item || !got) throw new HttpError(409, 'That program is not ready.');
    const { dir, manifest } = got;
    const spec = CliSpec.parse(manifest.spec);
    const parsed = RunInput.safeParse(input ?? {});
    if (!parsed.success)
      throw new HttpError(
        400,
        'Give "args" as a list of texts, one argument each (for example ["--version"]).',
      );
    const { args, cwd: sub, stdin } = parsed.data;
    if ([...args, sub ?? ''].some((a) => a.includes('\0')))
      throw new HttpError(400, 'An argument is not text.');

    const seal = this.verify(dir);
    if (!seal.ok) {
      // Fail closed: it stays off until the owner installs it again.
      const why = `${item.name} is not what you installed any more (${seal.why}), so it does not run. Install it again from the Library.`;
      this.library.fail(id, why);
      throw new HttpError(409, why);
    }

    const data = this.dataDir(id);
    mkdirSync(join(data, '.tmp'), { recursive: true });
    const work = (agentId && this.workdir(agentId)) || data;
    mkdirSync(work, { recursive: true });
    let cwd = work;
    if (sub) {
      cwd = resolve(work, sub);
      if (!existsSync(cwd) || !statSync(cwd).isDirectory() || !inside(work, cwd))
        throw new HttpError(400, `“${sub}” is not a folder inside your working folder.`);
    }

    const filled = fill(asTool(spec), manifest, item, data);
    const read = [dir, ...filled.read];
    const bins: string[] = [];
    let argv: string[];
    let runtimeEnv: Record<string, string> = {};
    if (spec.runtime === 'node') {
      const node = await nodeRuntime();
      argv = [node.command, seal.entry];
      runtimeEnv = node.env;
      read.push(...runtimeReadDirs(node));
    } else if (spec.runtime === 'python') {
      argv = [join(dir, '.venv', 'bin', 'python'), seal.entry];
      runtimeEnv = { PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', PYTHONUNBUFFERED: '1' };
      read.push(...runtimeReadDirs());
      bins.push(join(dir, '.venv', 'bin'));
    } else {
      argv = [seal.entry];
    }
    argv.push(...filled.args, ...args);
    const boxed = boxTool(argv, {
      read,
      // (On Linux the box starts in the first of these, so the folder to run in comes first.)
      write: [...new Set([cwd, work, data, ...filled.write])],
      internet: item.settings.network,
      // Everything it starts ends with it.
      ownProcesses: true,
    });
    if (!boxed) throw new HttpError(503, noBox());
    if (this.running >= MAX_AT_ONCE)
      throw new HttpError(
        429,
        'Too many programs are running at once. Wait for one to finish, then try again.',
      );

    // A clean environment: none of the owner's logins or keys, only what this item was given.
    const env = boxEnv(
      {
        PATH: [...bins, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
        HOME: data,
        TMPDIR: join(data, '.tmp'),
        XDG_CACHE_HOME: join(data, '.cache'),
        XDG_CONFIG_HOME: join(data, '.config'),
        XDG_DATA_HOME: join(data, '.local', 'share'),
        LANG: process.env.LANG || 'en_US.UTF-8',
        ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
        ...runtimeEnv,
      },
      filled.env,
    );
    this.running++;
    const t0 = Date.now();
    try {
      const res = await new Promise<{ code: number | null; out: string; err: string; timedOut: boolean }>(
        (done, fail) => {
          const child = spawn(boxed[0] as string, boxed.slice(1), {
            cwd,
            env,
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: true, // its own group, so everything it started stops with it
          });
          const out: Buffer[] = [];
          const err: Buffer[] = [];
          let outN = 0;
          let errN = 0;
          let timedOut = false;
          const stop = () => {
            try {
              if (child.pid) process.kill(-child.pid, 'SIGKILL');
            } catch {
              child.kill('SIGKILL');
            }
          };
          let settled = false;
          const finish = (code: number | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            done({ code, out: capped(out, outN, MAX_OUT), err: capped(err, errN, MAX_ERR), timedOut });
          };
          const timer = setTimeout(() => {
            timedOut = true;
            stop();
            // Something it started may still hold its output open for a while (on Linux a
            // child of the boxed program outlives it for a moment): the answer does not wait for that.
            child.stdout.destroy();
            child.stderr.destroy();
            finish(null);
          }, spec.timeoutSeconds * 1000);
          child.stdout.on('data', (d: Buffer) => {
            if (outN < MAX_OUT * 4) out.push(d);
            outN += d.length;
          });
          child.stderr.on('data', (d: Buffer) => {
            if (errN < MAX_ERR * 4) err.push(d);
            errN += d.length;
          });
          child.on('error', (e) => {
            clearTimeout(timer);
            fail(new HttpError(502, `${item.name} did not start: ${e.message.slice(0, 200)}`));
          });
          child.on('close', (code) => finish(code));
          child.stdin.on('error', () => undefined); // it may not read its input at all
          child.stdin.end(stdin ?? '');
        },
      );
      const took = `${((Date.now() - t0) / 1000).toFixed(1)} s`;
      const head = res.timedOut
        ? `Stopped: it ran longer than ${spec.timeoutSeconds} seconds.`
        : `Exit code ${res.code ?? 'none (it was stopped)'} (${took}).`;
      const blocked =
        res.code !== 0 &&
        /Operation not permitted|EPERM|EACCES|EROFS|Permission denied|Read-only file system/i.test(res.err)
          ? `\n(The box stopped it from touching something outside your working folder${item.settings.network ? '' : ', or from using the internet'}.)`
          : '';
      return {
        text: [
          head + blocked,
          res.out.trim() ? `--- what it printed ---\n${res.out.trimEnd()}` : '(it printed nothing)',
          ...(res.err.trim() ? [`--- its messages ---\n${res.err.trimEnd()}`] : []),
        ].join('\n'),
        ...(res.timedOut || res.code !== 0 ? { isError: true } : {}),
      };
    } finally {
      this.running--;
    }
  }
}

// ── Installing ──────────────────────────────────────────────────────────────

/** The one downloaded file of a release (fetched and checked by the Library before the plan). */
function downloaded(dir: string): string | undefined {
  try {
    const files = readdirSync(dir).filter((f) => !f.startsWith('.') && lstatSync(join(dir, f)).isFile());
    return files.length === 1 ? files[0] : undefined;
  } catch {
    return undefined;
  }
}

/** Unpack a checked download inside a box that can write nowhere but the target folder. */
async function unpack(dir: string, file: string): Promise<string> {
  const out = join(dir, 'unpacked');
  mkdirSync(out, { recursive: true });
  const archive = join(dir, file);
  const argv = /\.zip$/i.test(file)
    ? process.platform === 'darwin'
      ? [TAR, '-xf', archive, '-C', out] // bsdtar reads zip
      : ['/usr/bin/unzip', '-q', '-o', archive, '-d', out]
    : [TAR, '-xf', archive, '-C', out];
  const boxed = boxTool(argv, { read: [dir], write: [out], internet: false });
  if (!boxed) throw new HttpError(503, noBox());
  try {
    await run(boxed[0] as string, boxed.slice(1), {
      cwd: out,
      timeout: 300_000,
      env: { PATH: '/usr/bin:/bin', HOME: out, TMPDIR: out },
    });
  } catch (err) {
    throw new Error(`it could not be unpacked: ${(err as Error).message.slice(0, 200)}`);
  }
  // Nothing in it may point outside itself.
  const walk = (p: string) => {
    for (const name of readdirSync(p)) {
      const q = join(p, name);
      const s = lstatSync(q);
      if (s.isSymbolicLink()) {
        if (!existsSync(q) || !inside(out, q))
          throw new Error(`it has a link that leaves its own folder (${name})`);
      } else if (s.isDirectory()) walk(q);
    }
  };
  walk(out);
  // Most downloads have one folder at the top, named after the version and the kind of computer:
  // the program's path is counted from inside it.
  const top = readdirSync(out);
  const only = top.length === 1 ? join(out, top[0] as string) : undefined;
  return only && lstatSync(only).isDirectory() ? only : out;
}

/** The program file of a binary item: inside the unpacked download, or the download itself. */
function binaryEntry(dir: string, spec: CliSpec, root: string): string {
  const file = join(root, spec.path ?? spec.command);
  if (!existsSync(file) || !inside(dir, file) || !statSync(file).isFile())
    throw new Error(`its program file “${spec.path ?? spec.command}” is not in the download`);
  return realpathSync(file);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The "Programs" kind of Library item. */
export function cliHandler(programs: Programs, tools: LibraryTools): LibraryHandler<CliSpec> {
  return {
    kind: 'cli',
    spec: CliSpec,

    plan(spec, { dir, manifest }) {
      if (sandboxKind() === 'none') throw new HttpError(503, noBox());
      const steps: string[] = [];
      const warnings: string[] = [];
      const pkg = spec.package ? `${spec.package.name} ${spec.package.version}` : manifest.name;
      const src = manifest.source;
      if (spec.runtime === 'node') {
        if (existsSync(join(dir, 'package-lock.json'))) {
          const { packages, scripts, problems } = lockSummary(readLock(dir));
          if (problems.length)
            throw new HttpError(400, `its lockfile can't be installed safely: ${problems[0]}`);
          steps.push(
            `Installs ${pkg} and ${plural(packages.length - 1, 'part')} it needs from npm, each checked against its pinned fingerprint`,
          );
          if (scripts.length)
            warnings.push(
              `${plural(scripts.length, 'part')} normally run${scripts.length === 1 ? 's' : ''} code while installing. Offivelle Bots never runs it, so ${scripts.length === 1 ? 'that part' : 'those parts'} may not work.`,
            );
        } else if (npmTarball(dir)) {
          steps.push(`Installs ${pkg} from npm, and the parts it needs (versions at least 7 days old)`);
          warnings.push(
            "Its parts aren't pinned by its publisher: Offivelle Bots picks versions at least a week old when installing, but nobody checked them.",
          );
        } else throw new HttpError(400, 'a Node program needs a package-lock.json (or an npm package)');
        steps.push('Runs on the Node built into Offivelle Bots: nothing for you to install');
      } else if (spec.runtime === 'python') {
        steps.push(
          existsSync(join(dir, 'requirements.txt'))
            ? `Installs ${pkg} and the parts it needs from PyPI, each checked against its pinned fingerprint (ready-made only, nothing is built)`
            : `Installs ${pkg} from PyPI, and the parts it needs (versions at least 7 days old)`,
        );
        if (!existsSync(join(dir, 'requirements.txt')))
          warnings.push(
            "Its parts aren't pinned by its publisher: Offivelle Bots picks versions at least a week old when installing, but nobody checked them.",
          );
        steps.push(
          `Runs on Python ${spec.python} (downloaded once into Offivelle Bots' own folder, about 45 MB)`,
        );
      } else if (src.type === 'release') {
        const file = downloaded(dir);
        if (!file) throw new HttpError(400, 'its download is missing');
        steps.push(
          `Uses the ready-made program for this computer (${file}), already downloaded and checked against its pinned fingerprint`,
        );
        if (ARCHIVE.test(file))
          steps.push('Unpacks it inside a closed box, so nothing lands outside its own folder');
        else if (spec.path)
          throw new HttpError(400, 'its download is one file, so it cannot name a file inside it');
      } else if (src.type === 'inline' || src.type === 'git') {
        binaryEntry(dir, spec, dir);
        steps.push(`Uses the program file that comes with it (${spec.path ?? spec.command})`);
      } else throw new HttpError(400, 'a ready-made program needs a release download, or to bring its file');

      const picked = manifest.options.filter((o) => o.type === 'folder');
      const changes = picked.filter((o) => spec.folders[o.key] !== 'read').map((o) => o.label.toLowerCase());
      const reads = picked.filter((o) => spec.folders[o.key] === 'read').map((o) => o.label.toLowerCase());
      steps.push(
        [
          'Your bots run it only in a closed box: it changes only the working folder of the bot that runs it',
          changes.length ? `, and the folder you pick (${changes.join(', ')})` : '',
          reads.length ? `, reads the folder you pick (${reads.join(', ')})` : '',
          boxWords(),
          manifest.permissions.network ? '' : ', and it has no internet',
        ].join(''),
      );
      steps.push(
        spec.readOnly && manifest.signature
          ? 'Its publisher says it only reads, so your bots may run it without asking you'
          : 'The first time a bot wants to run it, you are asked, and you see the exact arguments. “Always allow” lets it run by itself from then on; an update asks you again',
      );
      steps.push(
        'Its file is checked before every run: if it was changed after you installed it, it does not run',
      );
      const shown = (s: string) =>
        s.replace(
          /\$\{(data|option\.([a-z][a-z0-9_]*)|secret\.([a-z][a-z0-9_]*))\}/g,
          (_m, _a, opt?: string, sec?: string) => {
            if (opt) return `‹${manifest.options.find((o) => o.key === opt)?.label ?? opt}›`;
            if (sec) return `‹your key: ${manifest.options.find((o) => o.key === sec)?.label ?? sec}›`;
            return '‹its own folder›';
          },
        );
      const env = Object.entries(spec.env).map(([k, v]) => `${k}=${shown(v)}`);
      steps.push(
        `The exact command: ${spec.command}${spec.args.length ? ` ${spec.args.map(shown).join(' ')}` : ''} ‹what the bot adds›${
          env.length ? `, with ${env.join(', ')}` : ''
        }. Never longer than ${spec.timeoutSeconds} seconds`,
      );
      if (manifest.permissions.network)
        warnings.push(
          'It uses the internet: files in a bot’s working folder can leave this computer through it, and what it brings back is treated as outside content.',
        );
      return { steps, warnings };
    },

    async install(spec, { dir, manifest, item }) {
      if (sandboxKind() === 'none') throw new HttpError(503, noBox());
      await tools.stop(item.id);
      mkdirSync(join(tools.dataDir(item.id), '.tmp'), { recursive: true });
      const src = manifest.source;
      let entry: string;
      if (spec.runtime === 'node') {
        if (existsSync(join(dir, 'package-lock.json'))) await installLock(dir);
        else {
          const tgz = npmTarball(dir);
          if (!tgz || src.type !== 'npm') throw new Error('a Node program needs a package-lock.json');
          await lockFromTarball(dir, tgz, src.name);
          await installLock(dir, { local: { [`./${tgz}`]: join(dir, tgz) } });
        }
        const tool = asTool(spec);
        entry = entryFile(dir, tool, rootPackage(dir, tool));
      } else if (spec.runtime === 'python') {
        const tool = asTool(spec);
        await installPython(
          dir,
          tool,
          src.type === 'pypi' ? { name: src.name, sha256: src.sha256 } : undefined,
        );
        entry = entryFile(dir, tool);
      } else if (src.type === 'release') {
        const file = downloaded(dir);
        if (!file) throw new Error('its download is missing');
        entry = ARCHIVE.test(file)
          ? binaryEntry(dir, spec, await unpack(dir, file))
          : realpathSync(join(dir, file));
        chmodSync(entry, 0o755);
      } else {
        entry = binaryEntry(dir, spec, dir);
        chmodSync(entry, 0o755);
      }
      if (!inside(dir, entry)) throw new Error('its program file is outside its own folder');
      const { changed } = programs.seal(dir, entry);
      // Its one action, recorded like any tool's (its words are the owner's to review if they change).
      await tools.recordInstall(item, manifest, asTool(spec), dir);
      // "Always allow" was for the file the owner approved: a different file asks again.
      return { made: { tools: ['run'] }, ...(changed ? { askAgain: true } : {}) };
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

    stop: (item) => tools.stop(item.id),

    /** "Check now": every file is read and compared with what was installed. */
    async health(item) {
      if (sandboxKind() === 'none') return { ok: false, detail: noBox() };
      const got = programs.files(item.id);
      if (!got) return { ok: false, detail: item.error ?? 'It is not ready.' };
      const seal = programs.verify(got.dir, true);
      return seal.ok
        ? { ok: true, detail: 'Exactly as installed. It runs only in its closed box.' }
        : { ok: false, detail: `It is not what you installed any more (${seal.why}). Install it again.` };
    },
  };
}
