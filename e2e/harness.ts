/**
 * End-to-end harness: a throwaway world (its own home folder, vault, ports and stand-in AI tools)
 * with the real daemon serving the real built web app, driven in Chrome.
 *
 * Nothing here touches the owner's world: HOME, OFFIVELLE_HOME and OFFIVELLE_VAULT all point into a
 * temporary folder, so the daemon cannot see ~/.offivelle, ~/.claude or ~/.codex.
 *
 *   pnpm e2e                 build the web app, then run every spec
 *   pnpm exec playwright test e2e/boot.spec.ts
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';
import { USE_LAUNCHER, writeLauncher } from './launcher.ts';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIST = join(REPO, 'apps/web/dist');

/** What a stand-in CLI reports; a test can change it while the world runs. */
export interface FakeCli {
  /** `false` removes the command, as on a computer that never installed it. */
  installed?: boolean;
  /** Claude: claudeai | console | none. Codex: chatgpt | apikey | none. */
  auth?: string;
  version?: string;
  /** A flag the CLI no longer accepts (it is missing from --help and fails when passed). */
  reject?: string;
  /** Every turn fails with this text, as the real tool words it (a used-up limit, a model the plan lacks). */
  fail?: string;
}

export interface WorldOptions {
  claude?: FakeCli;
  codex?: FakeCli;
  /** Extra environment for the daemon. */
  env?: Record<string, string>;
  /**
   * Use the CLIs really installed and signed in on this computer instead of the stand-ins
   * (the pre-release run). The world's data still lives in a temporary folder; only the CLIs'
   * own sign-ins are the owner's, and each turn uses a little of the owner's plan.
   */
  realClis?: boolean;
  /** Runs on the world's empty home folder before the daemon starts (to plant a damaged file). */
  prepare?: (home: string) => void;
}

export interface World {
  /** The page address, already carrying the sign-in token. */
  link: string;
  api: string;
  token: string;
  home: string;
  vault: string;
  /** Everything the daemon printed so far. */
  log(): string;
  setClaude(state: FakeCli): void;
  setCodex(state: FakeCli): void;
  /** Call the daemon's API as the owner. */
  call<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /**
   * Skips the first-run screens: the company is described and counts as set up, as after
   * onboarding with Claude. For tests that are about something else.
   */
  setUpCompany(): Promise<void>;
  stop(): Promise<void>;
}

/** Whether nothing listens on this port at this address (an address this computer lacks counts as free). */
function freeAt(port: number, host: string): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once('error', (err: NodeJS.ErrnoException) =>
      done(err.code !== 'EADDRINUSE' && host !== '127.0.0.1'),
    );
    probe.once('listening', () => probe.close(() => done(true)));
    probe.listen(port, host);
  });
}

/**
 * The next port free on both sides of "localhost": the page is opened at localhost, which the
 * browser may reach over IPv6, where another program on this computer can hold the same number.
 */
/** Whether something answers on this port at this address right now. */
function answersAt(port: number, host: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host });
    const end = (answer: boolean) => {
      socket.destroy();
      done(answer);
    };
    socket.setTimeout(400, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}

async function freePort(from: number): Promise<number> {
  for (let port = from; port <= from + 400; port += 1) {
    let free = true;
    // Able to listen AND nobody answering: on a Mac a program listening on every address (a dev
    // server) can share a port number with one listening on 127.0.0.1 only.
    for (const host of ['127.0.0.1', '::1']) {
      if (!(await freeAt(port, host)) || (await answersAt(port, host))) free = false;
    }
    if (free) return port;
  }
  throw new Error('no free port for the test world');
}

/**
 * A `claude` / `codex` command in the world's own bin folder that runs the stand-in: a two-line
 * script, or on Windows (which cannot start a script as a program) a small real program that
 * does the same (see launcher.ts).
 */
function writeShim(bin: string, name: 'claude' | 'codex', stateFile: string, state: FakeCli): void {
  const file = join(bin, name);
  if (state.installed === false) {
    // Removing the stand-in isn't enough: the daemon also looks where the real CLIs install
    // themselves (Homebrew, /usr/local/bin). A command that fails like a missing one hides those.
    if (USE_LAUNCHER) {
      // (As a file: given to Node on the command line, the arguments that follow would be read
      // as Node's own, and `--version` would answer.)
      const missing = join(bin, `${name}-missing.cjs`);
      writeFileSync(missing, 'process.stderr.write("command not found\\n");\nprocess.exit(127);\n');
      writeLauncher(bin, name, process.execPath, [missing]);
    } else {
      writeFileSync(file, '#!/bin/sh\necho "command not found" >&2\nexit 127\n');
      chmodSync(file, 0o755);
    }
    return;
  }
  writeFileSync(stateFile, JSON.stringify(state));
  const fake = join(REPO, 'apps/daemon/test', `fake-${name}.mjs`);
  if (USE_LAUNCHER) writeLauncher(bin, name, process.execPath, [fake, `--state=${stateFile}`]);
  else {
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${fake}" "--state=${stateFile}" "$@"\n`);
    chmodSync(file, 0o755);
  }
}

/** The variables Windows needs in every program's environment (none of them are personal). */
function windowsBasics(): Record<string, string> {
  if (process.platform !== 'win32') return {};
  const out: Record<string, string> = {};
  for (const name of ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP']) {
    const value = process.env[name];
    if (value) out[name] = value;
  }
  return out;
}

/**
 * Whether the test browser draws without a graphics card (the Ubuntu and Windows test machines,
 * or E2E_SOFTWARE=1 on a Mac). The app then opens in its Chat view by itself; these tests are
 * written for the office, so they ask for it, as an owner who switched to it would have.
 */
export const SOFTWARE_DRAWING = process.platform !== 'darwin' || !!process.env.E2E_SOFTWARE;

/**
 * Waits until the daemon we started is the one answering: it is still running, it has written
 * its own sign-in file, and its port answers. False if it stopped first.
 */
async function untilOurs(api: string, child: ChildProcess, tokensFile: string): Promise<boolean> {
  const deadline = Date.now() + (process.env.CI ? 60_000 : 30_000);
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    if (existsSync(tokensFile)) {
      try {
        const res = await fetch(`${api}/v1/health`, { signal: AbortSignal.timeout(1000) });
        // One more look: a daemon that lost its port to another world exits right about now.
        if (res.ok) {
          await new Promise((r) => setTimeout(r, 120));
          if (child.exitCode === null) return true;
        }
      } catch {
        // not listening yet
      }
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

/**
 * A stand-in for the Ollama app: answers which models are downloaded and what each can do
 * (the two questions the daemon asks it). Pass its `url` as OFFIVELLE_OLLAMA_URL.
 */
export async function startFakeOllama(
  models: Array<{ name: string; tools?: boolean }>,
): Promise<{ url: string; close(): Promise<void> }> {
  const { createServer: createHttp } = await import('node:http');
  const server = createHttp((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => {
      body += d.toString();
    });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') {
        res.end(
          JSON.stringify({
            models: models.map((m) => ({ name: m.name, details: { parameter_size: '20B' } })),
          }),
        );
      } else if (req.url === '/api/show') {
        const asked = (JSON.parse(body || '{}') as { model?: string }).model;
        const found = models.find((m) => m.name === asked);
        res.end(JSON.stringify({ capabilities: found?.tools ? ['completion', 'tools'] : ['completion'] }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  const port = await freePort(11500 + Math.floor(Math.random() * 300));
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/**
 * A stand-in for Offivelle Cluster (the makers' local-AI app): its model list, each model on one
 * of the owner's Macs. Pass its `env` to startWorld (it also makes any computer count as a Mac
 * with an Apple chip).
 */
export async function startFakeCluster(
  models: Array<{ id: string; mac?: string }>,
): Promise<{ env: Record<string, string>; close(): Promise<void> }> {
  const { createServer: createHttp } = await import('node:http');
  const server = createHttp((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/models') {
      res.end(
        JSON.stringify({
          object: 'list',
          data: models.map((m) => ({ id: m.id, object: 'model', owned_by: m.mac ?? 'This Mac' })),
        }),
      );
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  const port = await freePort(11800 + Math.floor(Math.random() * 300));
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return {
    env: { OFFIVELLE_CLUSTER_URL: `http://127.0.0.1:${port}`, OFFIVELLE_CLUSTER_ANY: '1' },
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/**
 * Starts the daemon with exactly this environment and waits for it to stop by itself:
 * for checking how it refuses to start (a busy port, a damaged data file).
 */
export function daemonStops(
  env: Record<string, string>,
  withinMs = 20_000,
): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    let out = '';
    const child = spawn(
      process.execPath,
      [join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'apps/daemon/src/index.ts')],
      {
        cwd: REPO,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH ?? '',
          LANG: 'en_US.UTF-8',
          // What Windows itself needs to start programs and find its temporary folder.
          ...windowsBasics(),
          TMPDIR: process.env.TMPDIR ?? tmpdir(),
          ...env,
        },
      },
    );
    child.stdout?.on('data', (d: Buffer) => {
      out += d.toString();
    });
    child.stderr?.on('data', (d: Buffer) => {
      out += d.toString();
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), withinMs);
    child.once('exit', (code) => {
      clearTimeout(timer);
      done({ code, out });
    });
  });
}

/** Two free ports next to each other, for a daemon and its page. */
export async function freePorts(): Promise<[number, number]> {
  const daemon = await freePort(7520 + Math.floor(Math.random() * 200) * 2);
  return [daemon, await freePort(daemon + 1)];
}

export async function startWorld(options: WorldOptions = {}): Promise<World> {
  if (!existsSync(join(WEB_DIST, 'index.html'))) {
    throw new Error('The web app is not built: run `pnpm --filter @offivelle/web build` (or `pnpm e2e`).');
  }
  // (The temporary folder by its full name: Windows may hand out a shortened one, RUNNER~1, and
  // then a file's path as a program reports it no longer starts with the world's own folder.)
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'mw-e2e-'));
  const user = join(root, 'user'); // stands in for the person's home folder
  const home = join(root, 'world');
  const vault = join(root, 'vault');
  const bin = join(home, 'bin');
  const fakes = join(root, 'fakes');
  for (const dir of [user, home, vault, bin, fakes]) mkdirSync(dir, { recursive: true });
  const states = { claude: join(fakes, 'claude.json'), codex: join(fakes, 'codex.json') };
  if (!options.realClis) {
    writeShim(bin, 'claude', states.claude, options.claude ?? {});
    writeShim(bin, 'codex', states.codex, options.codex ?? {});
  }

  if (options.prepare) {
    mkdirSync(join(home, 'runtime'), { recursive: true });
    options.prepare(home);
  }

  // Tests run several worlds at once. Each worker looks for ports in its own range, and a start
  // that still loses a port to someone else (the daemon then stops with its "port busy" code) is
  // tried again on other ports — never mistaken for healthy because another world answered there.
  const worker = Number(process.env.TEST_PARALLEL_INDEX ?? process.env.TEST_WORKER_INDEX ?? 0) % 40;
  const tokensFile = join(home, 'runtime', 'tokens.json');
  let out = '';
  let child: ChildProcess | undefined;
  let daemonPort = 0;
  let webPort = 0;
  /** Starts the daemon on the ports chosen so far. */
  const launch = () => {
    const started = spawn(
      process.execPath,
      [join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'apps/daemon/src/index.ts')],
      {
        cwd: REPO,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH ?? '',
          LANG: 'en_US.UTF-8',
          TMPDIR: process.env.TMPDIR ?? tmpdir(),
          // The stand-ins need nothing from the person's home; the real CLIs keep their sign-in there.
          HOME: options.realClis ? (process.env.HOME ?? user) : user,
          USERPROFILE: options.realClis ? (process.env.USERPROFILE ?? user) : user,
          ...(options.realClis && process.env.USER
            ? { USER: process.env.USER, LOGNAME: process.env.USER }
            : {}),
          OFFIVELLE_HOME: home,
          OFFIVELLE_VAULT: vault,
          OFFIVELLE_DAEMON_PORT: String(daemonPort),
          OFFIVELLE_WEB_PORT: String(webPort),
          OFFIVELLE_SERVE_WEB: '1',
          // No local AI unless a test starts a stand-in for it: nothing listens here.
          OFFIVELLE_OLLAMA_URL: 'http://127.0.0.1:9',
          OFFIVELLE_CLUSTER_URL: 'http://127.0.0.1:9',
          ...options.env,
        },
      },
    );
    started.stdout?.on('data', (d: Buffer) => {
      out += d.toString();
    });
    started.stderr?.on('data', (d: Buffer) => {
      out += d.toString();
    });
    return started;
  };

  const startedAt = Date.now();
  for (let attempt = 0; ; attempt++) {
    const base = 7600 + worker * 200 + Math.floor(Math.random() * 90) * 2;
    daemonPort = await freePort(base);
    webPort = await freePort(daemonPort + 1);
    const started = launch();
    child = started;
    const up = await untilOurs(`http://127.0.0.1:${daemonPort}`, started, tokensFile);
    if (up) break;
    if (started.exitCode === null) started.kill('SIGKILL');
    if (attempt >= 3 || (started.exitCode !== 76 && started.exitCode !== null && started.exitCode !== 0)) {
      throw new Error(`the daemon did not start (exit ${started.exitCode}):\n${out}`);
    }
    out += `\n[harness] ports ${daemonPort}/${webPort} were taken: trying others\n`;
  }
  // On a test machine: how long a world takes to start, to read next to a slow or failed run.
  if (process.env.CI) console.log(`[harness] world up in ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  let running = child;
  let stopped = false;
  // A daemon that asks to be started again (it does after "go back to a backup") is, as the
  // desktop app does it.
  const watch = (c: typeof child) => {
    c?.once('exit', (code) => {
      if (code !== 79 || stopped) return;
      out += '\n[harness] the daemon asked to be started again\n';
      running = launch();
      watch(running);
    });
  };
  watch(running);
  const api = `http://127.0.0.1:${daemonPort}`;
  const token = (JSON.parse(readFileSync(join(home, 'runtime', 'tokens.json'), 'utf8')) as { admin: string })
    .admin;

  return {
    link: `http://localhost:${webPort}/?token=${token}`,
    api,
    token,
    home,
    vault,
    log: () => out,
    setClaude: (state) => writeShim(bin, 'claude', states.claude, state),
    setCodex: (state) => writeShim(bin, 'codex', states.codex, state),
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
      const res = await fetch(`${api}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
      // Most routes answer JSON; a few (the brief, a note) answer plain text.
      const json = (res.headers.get('content-type') ?? '').includes('json');
      return (json && text ? JSON.parse(text) : text || undefined) as T;
    },
    async setUpCompany() {
      await this.call('POST', '/v1/setup/profile', {
        ownerName: 'Dana',
        companyName: 'Northwind Test',
        business: 'We roast and sell coffee beans online.',
      });
      await this.call('PATCH', '/v1/company', { onboarded: true });
    },
    async stop() {
      const stopAt = Date.now();
      stopped = true;
      if (running.exitCode === null) {
        const gone = new Promise((r) => running.once('exit', r));
        // On Windows stopping a program leaves the ones it started (a stand-in brain in the
        // middle of an answer) running and holding their files: stop the whole family.
        if (process.platform === 'win32' && running.pid) {
          spawnSync('taskkill', ['/pid', String(running.pid), '/T', '/F'], {
            stdio: 'ignore',
            timeout: 15_000,
          });
        } else running.kill('SIGTERM');
        await Promise.race([
          gone,
          new Promise((r) => setTimeout(r, 5000)).then(() => running.kill('SIGKILL')),
        ]);
      }
      // On the Windows test machine deleting a world's folder took up to four minutes (files
      // still held for a while). It is a throwaway machine: its temporary folder goes with it.
      if (!(process.platform === 'win32' && process.env.CI)) {
        try {
          rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } catch (err) {
          // Windows won't delete a file something still holds for a moment longer. The folder is
          // in the temporary folder: left to the system's own clean-up, not a failed test.
          if (process.platform !== 'win32') throw err;
        }
      }
      if (process.env.CI)
        console.log(`[harness] world stopped in ${((Date.now() - stopAt) / 1000).toFixed(1)} s`);
    },
  };
}

/** Text that must never reach a person: leaked values and developer wording. */
const BAD_TEXT = /\bundefined\b|\bNaN\b|\[object Object\]|\bENOENT\b|\bEACCES\b|\bpnpm\b|\bnpm run\b/;

export interface Problems {
  /** Console errors, uncaught page errors, failed or 5xx requests since the page opened. */
  list: string[];
  /** For reading after a failure: answers that said no and the live connection's ups and downs, with times. */
  seen: string[];
  /** Mark a known, intended problem (a test that breaks something on purpose) so it does not fail the test. */
  allow(pattern: RegExp): void;
}

/** Fails if the visible page shows a leaked value or developer wording. */
export async function expectCleanText(page: Page): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  const hit = BAD_TEXT.exec(text);
  const where = hit ? text.slice(Math.max(0, hit.index - 60), hit.index + 60).replace(/\s+/g, ' ') : '';
  expect(hit, `the page shows "${hit?.[0]}" near: …${where}…`).toBeNull();
}

export const test = base.extend<{
  worldOptions: WorldOptions;
  world: World;
  problems: Problems;
  /** The world's page, opened and signed in. */
  app: Page;
}>({
  worldOptions: [{}, { option: true }],
  world: async ({ worldOptions }, use, info) => {
    const world = await startWorld(worldOptions);
    await use(world);
    if (info.status !== info.expectedStatus) {
      await info.attach('daemon.log', { body: world.log(), contentType: 'text/plain' });
    }
    await world.stop();
  },
  problems: async ({ page }, use) => {
    const list: string[] = [];
    const seen: string[] = [];
    const allowed: RegExp[] = [];
    const note = (line: string) => {
      if (!allowed.some((re) => re.test(line))) list.push(line.slice(0, 300));
    };
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      // "Failed to load resource" doesn't say which one: add where it was (without the sign-in part).
      const from = m.location().url;
      let where = '';
      try {
        where = from ? ` (${new URL(from).pathname})` : '';
      } catch {
        where = '';
      }
      note(`console: ${m.text()}${/Failed to load resource/.test(m.text()) ? where : ''}`);
    });
    page.on('pageerror', (e) => note(`page error: ${String(e)}`));
    page.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? '';
      if (!/ERR_ABORTED/.test(why)) note(`request failed: ${r.method()} ${new URL(r.url()).pathname} ${why}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 500)
        note(`server error ${r.status()}: ${r.request().method()} ${new URL(r.url()).pathname}`);
    });
    // Not problems by themselves, but what to read when a page never connects: every answer that
    // said no, and what happened to its live connection.
    const t0 = Date.now();
    const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
    page.on('response', (r) => {
      if (r.status() >= 400 && seen.length < 40)
        seen.push(`${at()} ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
    });
    page.on('requestfailed', (r) => {
      if (seen.length < 40)
        seen.push(
          `${at()} failed ${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText ?? ''}`,
        );
    });
    page.on('websocket', (ws) => {
      seen.push(`${at()} live connection opened`);
      ws.on('close', () => seen.push(`${at()} live connection closed`));
      ws.on('socketerror', (e) => seen.push(`${at()} live connection error: ${String(e).slice(0, 120)}`));
    });
    await use({ list, seen, allow: (pattern) => allowed.push(pattern) });
    // (What a test allows also covers what happened before it said so: the page is already open
    // when the test's first line runs.)
    const left = list.filter((line) => !allowed.some((re) => re.test(line)));
    expect(left, 'problems the page ran into').toEqual([]);
  },
  page: async ({ page }, use) => {
    if (SOFTWARE_DRAWING) {
      await page.addInitScript(`try {
        if (!localStorage.getItem('mw-settings')) localStorage.setItem('mw-settings', '{"view":"office","v":2}');
      } catch {}`);
    }
    await use(page);
  },
  app: async ({ page, world, problems }, use) => {
    const openedAt = Date.now();
    // E2E_SLOW=6 makes the page's own work six times slower, to see on a Mac what the slow
    // Windows test machine sees (use it with E2E_SOFTWARE=1).
    const slow = Number(process.env.E2E_SLOW ?? 0);
    if (slow > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    }
    await page.goto(world.link);
    if (process.env.CI)
      console.log(`[harness] page loaded in ${((Date.now() - openedAt) / 1000).toFixed(1)} s`);
    try {
      await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
        timeout: process.env.CI ? 60_000 : 30_000,
      });
      if (process.env.CI)
        console.log(`[harness] page live in ${((Date.now() - openedAt) / 1000).toFixed(1)} s`);
    } catch (err) {
      // Say how far the page got: not loaded, loaded but not connected, or showing an error.
      const seen = await page
        .evaluate(
          `JSON.stringify({ loaded: document.readyState, app: !!window.__world, connection: window.__world ? window.__world.store.getState().connection : null, text: document.body.innerText.slice(0, 200) })`,
        )
        .catch((e) => `the page did not answer: ${String(e).slice(0, 120)}`);
      throw new Error(
        `the page did not connect to its world. ${seen}\n${problems.seen.join('\n')}\n${problems.list.join('\n')}\n${String(err)}`,
      );
    }
    await use(page);
    await expectCleanText(page);
  },
});

export { expect };

declare global {
  interface Window {
    __world?: {
      store: { getState(): Record<string, unknown> & { connection: string }; setState(s: object): void };
      errors(): readonly { where: string; message: string }[];
    };
    __office?: { frames(): number; canvas(): [number, number]; quality(): string; screens(): string[] };
  }
}
