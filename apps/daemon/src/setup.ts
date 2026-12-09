import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { arch, cpus, freemem, platform, totalmem } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cleanClaudeEnv, paths } from '@offivelle/runtime';
import { clusterInfo, clusterUrl } from './cluster.ts';
import { newerThan } from './compat.ts';
import { TAR } from './library/npm-lock.ts';
import { forgetAuth, ownCodexFile } from './system.ts';

/**
 * Getting a brain ready from inside the app — installing Claude Code or Codex, signing in to
 * ChatGPT, downloading a local model — as jobs the onboarding screens watch. Only the official
 * tools sign in; Offivelle Bots never sees a password or token.
 */

export type SetupJobKind =
  | 'claude-install'
  | 'codex-install'
  | 'codex-login'
  | 'ollama-pull'
  | 'cluster-install'
  | 'cluster-model';

export interface SetupJob {
  id: string;
  kind: SetupJobKind;
  status: 'running' | 'done' | 'failed';
  startedAt: number;
  endedAt?: number;
  /** 0–1 when known (downloads). */
  progress?: number;
  /** The last lines of output, for "what is it doing". */
  lines: string[];
  /** What the screen shows: the ChatGPT sign-in link and code, an installed version… */
  result?: Record<string, string>;
  error?: string;
}

/**
 * The Codex release Offivelle Bots installs on demand: OpenAI's own package (Apache-2.0), checked
 * against the SHA-256 published with that release before it is unpacked.
 */
export const CODEX_RELEASE = {
  // 0.169.0 (2026-11-13): checked on 2026-11-16 with the option check, a real turn and the plan meter.
  tag: 'rust-v0.169.0',
  version: '0.169.0',
  sha256: {
    'aarch64-apple-darwin': '8a232260df7a12c5e83e0b4b7659e1c8d9259b41942517bc0068d8ab55c36461',
    'x86_64-apple-darwin': '0a3c392235b4712409495ced02bbe0662ce7a038232766d1c1c34af74e905c2f',
    'aarch64-unknown-linux-musl': 'c8d0b4ab2a97c595b70b10412d36d0d5464dcef1e1d3246b073d48017cdf5a4f',
    'x86_64-unknown-linux-musl': '3b8ed091149cc63a59046b9f094bcfa21cdb4dda15ede441ce369bcee4a71ba0',
    'aarch64-pc-windows-msvc': '75318180f853d1846f6542f3f6409bfeae4553b91cac6aaaa08c64ee16e7a534',
    'x86_64-pc-windows-msvc': '456db280d16f4393cd99a398f11b4a14a3ede68b6bd31610ce41fb10d6b65737',
  } as Record<string, string>,
};

/**
 * Download to a file, and notice when it stops moving: a download that hangs on a bad connection
 * would otherwise sit at "Downloading…" for ever. Returns the size and SHA-256 of what arrived.
 */
export async function download(
  url: string,
  file: string,
  o: { stallMs?: number; timeoutMs?: number; maxBytes?: number; onProgress?: (part: number) => void } = {},
): Promise<{ bytes: number; sha256: string }> {
  const stallMs = o.stallMs ?? (Number(process.env.OFFIVELLE_DOWNLOAD_STALL_MS) || 45_000);
  const stop = new AbortController();
  let why = '';
  const give = (reason: string) => {
    why = reason;
    stop.abort();
  };
  const overall = setTimeout(() => give('it took too long'), o.timeoutMs ?? 30 * 60_000);
  let stall = setTimeout(() => give('the server did not answer'), stallMs);
  const moved = () => {
    clearTimeout(stall);
    stall = setTimeout(
      () =>
        give(`it stopped moving for ${Math.round(stallMs / 1000)} seconds (check the internet connection)`),
      stallMs,
    );
  };
  try {
    const res = await fetch(url, { redirect: 'follow', signal: stop.signal });
    if (!res.ok || !res.body) throw new Error(`the download failed (${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    if (o.maxBytes && total > o.maxBytes) throw new Error('it is much bigger than it should be');
    const hash = createHash('sha256');
    let bytes = 0;
    const counted = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]).on(
      'data',
      (chunk: Buffer) => {
        bytes += chunk.length;
        hash.update(chunk);
        moved();
        if (o.maxBytes && bytes > o.maxBytes) give('it is much bigger than it should be');
        if (total) o.onProgress?.(bytes / total);
      },
    );
    moved();
    await pipeline(counted, createWriteStream(file));
    return { bytes, sha256: hash.digest('hex') };
  } catch (err) {
    rmSync(file, { force: true });
    throw new Error(why ? `The download did not finish: ${why}.` : (err as Error).message);
  } finally {
    clearTimeout(overall);
    clearTimeout(stall);
  }
}

/**
 * The Codex that Offivelle Bots installed itself (never the owner's own copy), and whether this
 * version of Offivelle Bots comes with a newer one.
 */
export function ownCodex(): { version: string; update?: string } | undefined {
  let version = ownCodexFile()?.version;
  if (!version) {
    // A copy installed by an earlier version of the app: only its link says which one it is.
    try {
      version = basename(dirname(dirname(realpathSync(join(paths().home, 'bin', 'codex')))));
    } catch {
      return undefined;
    }
  }
  if (!/^\d+\.\d+\.\d+/.test(version)) return undefined;
  return {
    version,
    ...(newerThan(CODEX_RELEASE.version, version) ? { update: CODEX_RELEASE.version } : {}),
  };
}

export function codexTriple(os = platform(), cpu = arch()): string | undefined {
  const a = cpu === 'arm64' ? 'aarch64' : cpu === 'x64' ? 'x86_64' : undefined;
  if (!a) return undefined;
  if (os === 'darwin') return `${a}-apple-darwin`;
  if (os === 'linux') return `${a}-unknown-linux-musl`;
  if (os === 'win32') return `${a}-pc-windows-msvc`;
  return undefined;
}

/** Terminal colors and cursor codes out of CLI output. */
export function plain(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape sequences
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
}

/** The link and one-time code from `codex login --device-auth`. */
export function parseDeviceAuth(output: string): { url?: string; code?: string } {
  const text = plain(output);
  const url = /https:\/\/\S+/.exec(text)?.[0];
  const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b/.exec(text)?.[0];
  return { ...(url ? { url } : {}), ...(code ? { code } : {}) };
}

/** RAM, free memory and CPU, to pick a local model that fits. */
export function machine() {
  return {
    platform: platform(),
    arch: arch(),
    ramGb: Math.round(totalmem() / 2 ** 30),
    freeRamGb: Math.round(freemem() / 2 ** 30),
    cores: cpus().length,
  };
}

const MAX_LINES = 40;

export interface SetupOptions {
  /** The command that installs Claude Code (tests; default: Anthropic's official installer, see `claudeInstallUrl`). */
  claudeInstaller?: readonly string[];
  /** Where Anthropic's installer script comes from (tests point this at a local server). */
  claudeInstallUrl?: string;
  /** How to run Codex (tests use a fake). */
  codexCommand?: readonly string[];
  /** Where Codex packages come from (tests point this at a local server). */
  codexBaseUrl?: string;
  /** Overrides the pinned checksums (tests). */
  codexSha256?: Record<string, string>;
  /** Ollama's local API. */
  ollamaUrl?: string;
  /** Where Offivelle Cluster's installer comes from (tests point this at a local server). */
  clusterInstallUrl?: string;
  /** How often to ask Cluster how a model download goes (tests: quickly). */
  clusterPollMs?: number;
}

/** A download job as Offivelle Cluster reports it. */
interface ClusterJob {
  id: string;
  status: string;
  bytes_done?: number;
  bytes_total?: number;
  error?: string;
}

export class Setup {
  private readonly jobs = new Map<string, SetupJob>();
  private readonly children = new Map<string, ChildProcess>();

  constructor(private readonly opts: SetupOptions = {}) {}

  get(id: string): SetupJob | undefined {
    return this.jobs.get(id);
  }

  list(): SetupJob[] {
    return [...this.jobs.values()].sort((a, b) => b.startedAt - a.startedAt);
  }

  /** Stop running jobs (daemon shutdown). */
  stopAll(): void {
    for (const child of this.children.values()) child.kill();
    this.children.clear();
  }

  /** One job per kind at a time: asking again returns the one already running. */
  private start(
    kind: SetupJobKind,
    work: (job: SetupJob, log: (text: string) => void) => Promise<Record<string, string> | undefined>,
  ): SetupJob {
    const running = [...this.jobs.values()].find((j) => j.kind === kind && j.status === 'running');
    if (running) return running;
    const job: SetupJob = {
      id: randomBytes(6).toString('hex'),
      kind,
      status: 'running',
      startedAt: Date.now(),
      lines: [],
    };
    this.jobs.set(job.id, job);
    const log = (text: string) => {
      for (const line of plain(text).split('\n')) {
        if (line.trim()) job.lines.push(line.trimEnd());
      }
      if (job.lines.length > MAX_LINES) job.lines.splice(0, job.lines.length - MAX_LINES);
    };
    work(job, log)
      .then((result) => {
        job.status = 'done';
        if (result) job.result = { ...job.result, ...result };
        job.progress = 1;
      })
      .catch((err: Error) => {
        job.status = 'failed';
        job.error = err.message.slice(0, 500);
      })
      .finally(() => {
        job.endedAt = Date.now();
        forgetAuth();
      });
    return job;
  }

  /** Run a command, logging its output; resolves with the full output when it exits 0. */
  private exec(jobId: string, command: readonly string[], log: (text: string) => void, timeoutMs: number) {
    const [bin = '', ...args] = command;
    return new Promise<string>((resolve, reject) => {
      let out = '';
      const child = spawn(bin, args, { env: cleanClaudeEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      this.children.set(jobId, child);
      const timer = setTimeout(() => child.kill(), timeoutMs);
      const take = (d: Buffer) => {
        out += d.toString();
        log(d.toString());
      };
      child.stdout?.on('data', take);
      child.stderr?.on('data', take);
      child.on('error', (err) => {
        clearTimeout(timer);
        this.children.delete(jobId);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        this.children.delete(jobId);
        if (code === 0) resolve(out);
        else reject(new Error(plain(out).trim().split('\n').at(-1) || `exited with code ${code}`));
      });
    });
  }

  /**
   * Claude Code through Anthropic's official installer (into ~/.local/bin, where it keeps itself
   * up to date). The owner agreed on screen first; Offivelle Bots doesn't ship Claude Code itself.
   */
  installClaude(): SetupJob {
    return this.start('claude-install', async (job, log) => {
      if (this.opts.claudeInstaller) {
        await this.exec(job.id, this.opts.claudeInstaller, log, 10 * 60_000);
        return { done: 'Claude Code is installed' };
      }
      // The installer is saved first and run only when all of it arrived: half a script from a
      // connection that dropped is never run.
      const tmp = join(paths().home, 'tmp');
      mkdirSync(tmp, { recursive: true, mode: 0o700 });
      // Anthropic has one installer for Windows (PowerShell) and one for Mac and Linux (a shell script).
      const win = platform() === 'win32' && !this.opts.claudeInstallUrl?.endsWith('.sh');
      const script = join(tmp, `claude-install-${job.id}.${win ? 'ps1' : 'sh'}`);
      try {
        log("Getting Anthropic's installer…");
        const { bytes } = await download(
          this.opts.claudeInstallUrl ??
            (win ? 'https://claude.ai/install.ps1' : 'https://claude.ai/install.sh'),
          script,
          { timeoutMs: 2 * 60_000, maxBytes: 2 * 1024 * 1024 },
        );
        const head = readFileSync(script, 'utf8').slice(0, 200).trimStart();
        // A shell script says so in its first line; a page of HTML (a Wi-Fi sign-in) starts with "<".
        if (bytes < 100 || head.startsWith('<') || (!win && !head.startsWith('#!')))
          throw new Error(
            "What arrived is not Anthropic's installer (a sign-in page of a Wi-Fi network, perhaps). Check the internet connection and try again.",
          );
        await this.exec(
          job.id,
          win
            ? [
                'powershell.exe',
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy',
                'Bypass',
                '-File',
                script,
              ]
            : ['/bin/bash', script],
          log,
          10 * 60_000,
        );
        return { done: 'Claude Code is installed' };
      } finally {
        rmSync(script, { force: true });
      }
    });
  }

  /**
   * Codex, fetched only when the owner picks ChatGPT: the pinned release for this computer,
   * checked against its SHA-256, unpacked to ~/.offivelle/codex/<version> and linked as
   * ~/.offivelle/bin/codex (already on the path every agent run gets).
   */
  installCodex(): SetupJob {
    return this.start('codex-install', async (job, log) => {
      const triple = codexTriple();
      const sums = this.opts.codexSha256 ?? CODEX_RELEASE.sha256;
      const expected = triple ? sums[triple] : undefined;
      if (!triple || !expected) throw new Error(`Codex has no package for ${platform()} ${arch()}`);
      const home = paths().home;
      const dest = join(home, 'codex', CODEX_RELEASE.version);
      const bin = join(home, 'bin');
      const exe = platform() === 'win32' ? 'codex.exe' : 'codex';
      mkdirSync(bin, { recursive: true });
      if (!existsSync(join(dest, 'bin', exe))) {
        const base =
          this.opts.codexBaseUrl ?? `https://github.com/openai/codex/releases/download/${CODEX_RELEASE.tag}`;
        const name = `codex-package-${triple}.tar.gz`;
        const archive = join(home, 'codex', `${name}.part`);
        mkdirSync(join(home, 'codex'), { recursive: true });
        log(`Downloading Codex ${CODEX_RELEASE.version}…`);
        const got = await download(`${base}/${name}`, archive, {
          maxBytes: 600 * 1024 * 1024,
          onProgress: (part) => {
            job.progress = Math.min(0.95, part);
          },
        });
        if (got.sha256 !== expected) {
          rmSync(archive, { force: true });
          throw new Error('the download did not match its published checksum, so it was thrown away');
        }
        log('Checksum OK — unpacking…');
        rmSync(dest, { recursive: true, force: true });
        mkdirSync(dest, { recursive: true });
        await this.exec(job.id, [TAR, '-xzf', archive, '-C', dest], log, 5 * 60_000);
        rmSync(archive, { force: true });
        if (!existsSync(join(dest, 'bin', exe))) throw new Error('the Codex package had no codex program');
      }
      // Which copy is the app's own (Windows starts it from here by its full path)…
      writeFileSync(join(home, 'codex', 'current'), `${CODEX_RELEASE.version}\n`);
      // …and, where an ordinary person may make links, a link on the path every run gets.
      if (platform() !== 'win32') {
        const link = join(bin, exe);
        rmSync(link, { force: true });
        symlinkSync(join(dest, 'bin', exe), link);
      }
      // An earlier version this app installed is not needed any more.
      for (const old of readdirSync(join(home, 'codex')))
        if (/^\d+\.\d+\.\d+/.test(old) && old !== CODEX_RELEASE.version)
          rmSync(join(home, 'codex', old), { recursive: true, force: true });
      log(`Codex ${CODEX_RELEASE.version} is ready.`);
      return { version: CODEX_RELEASE.version };
    });
  }

  /**
   * "Sign in with ChatGPT" through Codex's own device sign-in: the screen shows Codex's link and
   * one-time code; the owner signs in on chatgpt.com; Codex saves its own login.
   */
  loginCodex(): SetupJob {
    const command = [...(this.opts.codexCommand ?? ['codex']), 'login', '--device-auth'];
    return this.start('codex-login', async (job, log) => {
      await this.exec(
        job.id,
        command,
        (text) => {
          log(text);
          const found = parseDeviceAuth(job.lines.join('\n'));
          if (found.url || found.code) job.result = { ...job.result, ...found };
        },
        15 * 60_000,
      );
      return { signedIn: 'chatgpt' };
    });
  }

  /**
   * Offivelle Cluster with one click: its own installer from the makers' site (a script, saved
   * first and run only when all of it arrived, like Claude's). It asks no password and starts
   * Cluster by itself; this job ends when Cluster answers on this Mac.
   */
  installCluster(): SetupJob {
    return this.start('cluster-install', async (job, log) => {
      const url =
        this.opts.clusterInstallUrl ??
        process.env.OFFIVELLE_CLUSTER_INSTALL_URL ??
        'https://offivelle.com/cluster/install.sh';
      const tmp = join(paths().home, 'tmp');
      mkdirSync(tmp, { recursive: true, mode: 0o700 });
      const script = join(tmp, `cluster-install-${job.id}.sh`);
      log('Getting Offivelle Cluster’s installer…');
      try {
        try {
          await download(url, script, { timeoutMs: 2 * 60_000, maxBytes: 2 * 1024 * 1024 });
        } catch (err) {
          throw new Error(
            /404/.test((err as Error).message)
              ? 'Offivelle Cluster can’t be downloaded yet — it is not online.'
              : `The installer could not be downloaded: ${(err as Error).message}`,
          );
        }
        // A shell script says so in its first line; a page of HTML (a Wi-Fi sign-in) starts with "<".
        if (!readFileSync(script, 'utf8').slice(0, 200).trimStart().startsWith('#!'))
          throw new Error(
            'What arrived is not Offivelle Cluster’s installer (a sign-in page of a Wi-Fi network, perhaps). Check the internet connection and try again.',
          );
        // About 4 GB of AI engines (5–15 minutes on a normal connection): give it time.
        try {
          await this.exec(job.id, ['/bin/sh', script], log, 45 * 60_000);
        } catch (err) {
          const why = (err as Error).message;
          // Without Apple's Command Line Tools the installer opens Apple's own installer and stops
          // (it calls them "Apple's developer tools"; its last line alone would read as half a sentence).
          if (
            /command line tools|xcode-select|needs Apple.s developer tools/i.test(
              `${why}\n${job.lines.join('\n')}`,
            )
          )
            throw new Error(
              'Apple’s installer for its Command Line Tools opened. Click Install in that window, wait until it finishes, then press Try again.',
            );
          throw new Error(
            why.replace(/^Orchard could not be installed/i, 'Offivelle Cluster could not be installed'),
          );
        }
      } finally {
        rmSync(script, { force: true });
      }
      log('Waiting for Offivelle Cluster to start…');
      for (let i = 0; i < 60; i++) {
        if ((await clusterInfo(true)).running) return { done: 'Offivelle Cluster is running' };
        await new Promise((r) => setTimeout(r, 2000));
      }
      throw new Error(
        'Offivelle Cluster was installed but did not start. Open it from its icon in the menu bar.',
      );
    });
  }

  /**
   * A model for Offivelle Cluster, from Hugging Face ("owner/name" or its address): Cluster
   * downloads it itself; this job ends when Cluster lists it.
   */
  clusterModel(link: string, node?: string): SetupJob {
    return this.start('cluster-model', async (job, log) => {
      const base = clusterUrl();
      log(`Asking Offivelle Cluster to download ${link}…`);
      // `node`: another of the owner's Macs (its address from Cluster); Cluster forwards it there.
      const res = await fetch(`${base}/api/install`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(node ? { link, node } : { link }),
        signal: AbortSignal.timeout(30_000),
      });
      const answer = (await res.json().catch(() => ({}))) as { job?: { id?: string }; error?: string };
      if (res.status === 409) return { model: link }; // already on this Mac
      if (!res.ok || !answer.job?.id)
        throw new Error(`Offivelle Cluster said no: ${answer.error ?? `error ${res.status}`}`);
      const id = answer.job.id;
      log('Downloading in Offivelle Cluster (its own window shows it too)…');
      // Cluster's own job says how far it is; big models take a while (up to 3 hours here).
      for (let i = 0; i < 2160; i++) {
        await new Promise((r) => setTimeout(r, this.opts.clusterPollMs ?? 5000));
        const now = (await this.clusterJobs(base, node)).find((j) => j.id === id);
        if (!now) continue; // Cluster restarting: it picks the download up again
        if (now.bytes_total) job.progress = Math.min(1, (now.bytes_done ?? 0) / now.bytes_total);
        if (now.status === 'failed') throw new Error(now.error || 'Offivelle Cluster could not download it.');
        if (now.status === 'done') {
          await clusterInfo(true);
          return { model: link };
        }
      }
      throw new Error('Offivelle Cluster did not finish the download in 3 hours.');
    });
  }

  /** Cluster's downloads: this Mac's in /api/jobs, another Mac's in /api/cluster under that Mac. */
  private async clusterJobs(base: string, node?: string): Promise<ClusterJob[]> {
    const get = (path: string) =>
      fetch(`${base}${path}`, { signal: AbortSignal.timeout(10_000) })
        .then((r) => r.json() as Promise<unknown>)
        .catch(() => ({}));
    if (!node) return ((await get('/api/jobs')) as { jobs?: ClusterJob[] }).jobs ?? [];
    const all = (await get('/api/cluster')) as {
      nodes?: Array<{ url?: string | null; jobs?: ClusterJob[] }>;
    };
    return all.nodes?.find((n) => n.url === node)?.jobs ?? [];
  }

  /** Download a local model through Ollama's own API, with progress. */
  pullModel(model: string): SetupJob {
    const url = this.opts.ollamaUrl ?? 'http://127.0.0.1:11434';
    return this.start('ollama-pull', async (job, log) => {
      log(`Downloading ${model}…`);
      const res = await fetch(`${url}/api/pull`, {
        method: 'POST',
        body: JSON.stringify({ model, name: model, stream: true }),
      });
      if (!res.ok || !res.body) throw new Error(`Ollama didn't answer (${res.status})`);
      let rest = '';
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        rest += Buffer.from(chunk).toString();
        const lines = rest.split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as {
            status?: string;
            total?: number;
            completed?: number;
            error?: string;
          };
          if (msg.error) throw new Error(msg.error);
          if (msg.total && msg.completed) job.progress = Math.min(0.99, msg.completed / msg.total);
          if (msg.status && job.lines.at(-1) !== msg.status) log(msg.status);
        }
      }
      return { model };
    });
  }
}
