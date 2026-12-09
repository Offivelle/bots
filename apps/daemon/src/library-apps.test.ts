// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} are Library placeholders the daemon fills in, not JS templates
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstallPlan, LibraryManifest } from '@offivelle/protocol';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sandboxKind } from './automations/sandbox.ts';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { toolProfile } from './library/box.ts';
import { adminInstallScript, CONTAINER_TOOL, ContainerTool, NEEDS_TOOL } from './library/container.ts';
import { refuse, withoutOwnCookies } from './library/guard.ts';
import { removeTree } from './library/manager.ts';
import { plainModes } from './library/npm-lock.ts';
import { signManifest, trustKey } from './library/signing.ts';
import { AgentRunner, type RunIdentity } from './runner.ts';
import { buildServer } from './server.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const FAKE_APP = join(import.meta.dirname, '..', 'test', 'fake-app.mjs');
const FAKE_APP_TOOLS = join(import.meta.dirname, '..', 'test', 'fake-app-mcp.mjs');
const FAKE_CONTAINER = join(import.meta.dirname, '..', 'test', 'fake-container.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };
const boxed = sandboxKind() === 'macos';
const DIGEST = `sha256:${'ab'.repeat(32)}`;

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

function writeItem(res: string, folder: string, manifest: LibraryManifest, files: Record<string, string>) {
  const dir = join(res, 'world', 'library', folder);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [path, from] of Object.entries(files)) copyFileSync(from, join(dir, path));
  const listed = Object.keys(files).map((path) => {
    const data = readFileSync(join(dir, path));
    return { path, sha256: sha(data), bytes: data.length };
  });
  const signed = signManifest({ ...manifest, ...(listed.length ? { files: listed } : {}) }, pem);
  trustKey(signed.signature?.key as string, 'Tester');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(signed));
}

/** A native app (the fake app, on the Node built into Offivelle Bots), optionally with its own tools. */
function makeApp(
  res: string,
  opts: { version?: string; spec?: Record<string, unknown>; options?: LibraryManifest['options'] } = {},
) {
  const tmp = mkdtempSync(join(tmpdir(), 'offivelle-appsrc-'));
  writeFileSync(
    join(tmp, 'package.json'),
    JSON.stringify({ name: 'fake-board', version: '1.0.0', bin: { 'fake-app-tools': 'tools.mjs' } }),
  );
  writeItem(
    res,
    'board',
    {
      schema: 1,
      id: 'test.board',
      name: 'Board',
      version: opts.version ?? '1.0.0',
      kind: 'app',
      summary: 'A pretend whiteboard',
      publisher: { name: 'Tester' },
      license: 'MIT',
      source: { type: 'inline' },
      permissions: { network: false, files: [], shell: false, connectors: [] },
      options: opts.options ?? [],
      spec: {
        runs: 'native',
        native: {
          runtime: 'node',
          entry: 'app.mjs',
          env: { PORT: '${port}', APP_URL: '${url}', MADE_KEY: '${random.made}' },
        },
        health: '/health',
        ...opts.spec,
      },
    },
    { 'app.mjs': FAKE_APP, 'tools.mjs': FAKE_APP_TOOLS, 'package.json': join(tmp, 'package.json') },
  );
  rmSync(tmp, { recursive: true, force: true });
}

/** A bigger app in a container (Apple's container tool — here a pretend one). */
function makeContainerApp(res: string, source?: LibraryManifest['source']) {
  writeItem(
    res,
    'crm',
    {
      schema: 1,
      id: 'test.crm',
      name: 'CRM',
      version: '2.0.0',
      kind: 'app',
      summary: 'A pretend CRM',
      publisher: { name: 'Tester' },
      license: 'AGPL-3.0-only',
      source: source ?? { type: 'oci', image: 'docker.io/test/crm', digest: DIGEST },
      permissions: { network: false, files: [], shell: false, connectors: [] },
      options: [{ key: 'app_secret', label: 'Its secret', type: 'secret' }],
      spec: {
        runs: 'container',
        container: {
          port: 8080,
          env: { APP_SECRET: '${secret.app_secret}', APP_URL: '${url}' },
          volumes: [{ name: 'db', target: '/var/lib/crm' }],
          memory: '1G',
        },
        health: '/health',
      },
    },
    {},
  );
}

let dir: string;
let res: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-apps-'));
  res = mkdtempSync(join(tmpdir(), 'offivelle-res-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  process.env.OFFIVELLE_RESOURCES = res;
  process.env.OFFIVELLE_ACTION_WAIT_MS = '5000';
  process.env.OFFIVELLE_CONTAINER_BIN = join(dir, 'no-container-tool-here');
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  app = await buildServer(log, hub, tokens, runner);
});

afterEach(async () => {
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  for (const k of [
    'OFFIVELLE_RESOURCES',
    'OFFIVELLE_ACTION_WAIT_MS',
    'OFFIVELLE_CONTAINER_BIN',
    'OFFIVELLE_APP_IDLE_MS',
    'FAKE_CONTAINER_STATE',
    'FAKE_APP',
  ])
    delete process.env[k];
  rmSync(dir, { recursive: true, force: true });
  rmSync(res, { recursive: true, force: true });
});

const inspect = async (body: object) =>
  (
    await app.inject({ method: 'POST', url: '/v1/library/inspect', headers: admin, payload: body })
  ).json() as InstallPlan & { error?: string };

async function install(catalogId: string, settings: object = {}, secrets: object = {}) {
  const plan = await inspect({ catalogId });
  expect(plan.error, plan.error).toBeUndefined();
  const done = await app.inject({
    method: 'POST',
    url: '/v1/library/install',
    headers: admin,
    payload: { planId: plan.planId, settings, secrets },
  });
  return { plan, done };
}

async function open(id: string, headers: Record<string, string> = admin) {
  const r = await app.inject({ method: 'POST', url: `/v1/library/${id}/open`, headers, payload: {} });
  return {
    status: r.statusCode,
    body: r.json() as { url: string; name: string; internet: boolean; error?: string },
  };
}

const appState = async (id: string) =>
  (await app.inject({ method: 'GET', url: `/v1/library/${id}/app`, headers: admin })).json() as {
    running: boolean;
    agents: string;
    runs: string;
    keys: Array<{ key: string; label: string }>;
  };

/** A raw request to the app's door (to set any Host / Origin / Cookie header). */
function raw(url: string, headers: Record<string, string>, method = 'GET', body?: string) {
  const u = new URL(url);
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: Number(u.port), path: u.pathname + u.search, method, headers },
      (r) => {
        let text = '';
        r.on('data', (d) => {
          text += d;
        });
        r.on('end', () => resolve({ status: r.statusCode ?? 0, text }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

const until = async (check: () => boolean | Promise<boolean>, ms = 8000) => {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

const ports = (id: string) =>
  JSON.parse(readFileSync(join(dir, 'apps', id, 'ports.json'), 'utf8')) as { outer: number; inner: number };

function mcp(who: RunIdentity) {
  const token = runner.tokens.issue(who);
  const post = async (method: string, params: object) => {
    const r = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method, params },
    });
    return r.json() as {
      result: { tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean };
    };
  };
  return {
    list: async () => ((await post('tools/list', {})).result.tools ?? []).map((t) => t.name),
    call: async (name: string, args: object = {}) => {
      const r = (await post('tools/call', { name, arguments: args })).result;
      return { text: r.content?.[0]?.text ?? '', isError: !!r.isError };
    },
  };
}

async function invite(role: string) {
  const r = await app.inject({
    method: 'POST',
    url: '/v1/members',
    headers: admin,
    payload: { name: `A ${role}`, role },
  });
  const link = new URL((r.json() as { link: string }).link);
  const opened = await app.inject({ method: 'GET', url: `${link.pathname}${link.search}`, headers: host });
  return { ...host, cookie: String(opened.headers['set-cookie']).split(';')[0] as string };
}

// ── The door, and the box (no apps running) ──────────────────────────────────

describe('installing Node parts', () => {
  it('leaves files as npm would, even when a package ships folders nobody may read or write', () => {
    const root = mkdtempSync(join(tmpdir(), 'offivelle-modes-'));
    const locked = join(root, 'pkg', 'dist', 'parser');
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, 'index.js'), 'x');
    writeFileSync(join(root, 'pkg', 'run.sh'), '#!/bin/sh');
    chmodSync(join(root, 'pkg', 'run.sh'), 0o500);
    chmodSync(join(locked, 'index.js'), 0o400);
    chmodSync(locked, 0o111);
    plainModes(root);
    if (process.platform !== 'win32') expect(statSync(locked).mode & 0o777).toBe(0o755); // (Windows has no such permission bits)
    if (process.platform !== 'win32') expect(statSync(join(locked, 'index.js')).mode & 0o777).toBe(0o644); // (Windows has no such permission bits)
    if (process.platform !== 'win32') expect(statSync(join(root, 'pkg', 'run.sh')).mode & 0o777).toBe(0o755); // (Windows has no such permission bits)
    chmodSync(locked, 0o111);
    removeTree(root);
    expect(existsSync(root)).toBe(false);
  });
});

describe('the door in front of an app', () => {
  it('answers only at its own address and only to its own pages', () => {
    const get = (headers: Record<string, string>, method = 'GET') => refuse(5000, { headers, method });
    expect(get({ host: '127.0.0.1:5000' })).toBeNull();
    expect(get({ host: 'localhost:5000', origin: 'http://localhost:5000' })).toBeNull();
    // DNS rebinding: another name pointed at this computer.
    expect(get({ host: 'evil.example:5000' })).toBe('wrong address');
    expect(get({ host: '127.0.0.1:5001' })).toBe('wrong address');
    // Other websites, in the background.
    expect(get({ host: '127.0.0.1:5000', origin: 'https://evil.example' })).toBe('another website');
    expect(get({ host: '127.0.0.1:5000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' })).toBe(
      'another website',
    );
    // Offivelle Bots' own page (same site, another port) can't reach it either.
    expect(get({ host: 'localhost:5000', 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' })).toBe(
      'another website',
    );
    // A form posted from elsewhere is refused; following a link to it is fine.
    expect(
      get({ host: '127.0.0.1:5000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }, 'POST'),
    ).toBe('another website');
    expect(
      get({ host: '127.0.0.1:5000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }),
    ).toBeNull();
  });

  it("never passes on Offivelle Bots' own sign-in cookies", () => {
    expect(withoutOwnCookies('mw_admin=secret; theirs=1; mw_member=x')).toBe('theirs=1');
    expect(withoutOwnCookies('mw_admin=secret')).toBeUndefined();
    // …nor another world's on this computer (all of them live on localhost), device cookies too.
    expect(withoutOwnCookies('mw_admin_k3v9qa=s; mw_device=d; mw_member_p7h2md=m; theirs=1')).toBe(
      'theirs=1',
    );
    expect(withoutOwnCookies('mw_admin_toolongid=keep')).toBe('mw_admin_toolongid=keep');
    expect(withoutOwnCookies(undefined)).toBeUndefined();
  });

  it("the box: an app's page on one port only, and named local ports", () => {
    const p = toolProfile({ read: [], write: [], internet: false, serve: 41234, ports: [41235] });
    expect(p).toContain('(deny network*)');
    expect(p).toContain('(deny network-bind)');
    expect(p).toContain('(allow network-bind (local ip "localhost:41234"))');
    expect(p).toContain('(allow network-inbound (local ip "localhost:41234"))');
    expect(p).toContain('(allow network-outbound (remote ip "localhost:41235"))');
    expect(() => toolProfile({ read: [], write: [], internet: false, serve: 0 })).toThrow('not a port');
    // Tools without these options are unchanged.
    expect(toolProfile({ read: [], write: [], internet: false })).not.toContain('network-bind');
  });
});

// ── Apple's container tool ─────────────────────────────────────────────────

describe("Apple's container tool", () => {
  const SIGNED = [
    'Package "container.pkg":',
    '   Status: signed by a developer certificate issued by Apple for distribution',
    '   Notarization: trusted by the Apple notary service',
    '   Certificate Chain:',
    `    1. Developer ID Installer: Apple Inc. - Containerization (${CONTAINER_TOOL.team})`,
  ].join('\n');

  function fake(opts: { signature?: string; cancel?: boolean } = {}) {
    const calls: Array<{ file: string; args: string[] }> = [];
    const bin = join(dir, 'usr-local-bin-container');
    process.env.OFFIVELLE_CONTAINER_BIN = bin;
    let started = false;
    const tool = new ContainerTool(
      async (file, args) => {
        calls.push({ file, args });
        if (file === '/usr/sbin/pkgutil') return { stdout: opts.signature ?? SIGNED, stderr: '' };
        if (file === '/usr/bin/osascript') {
          if (opts.cancel)
            throw Object.assign(new Error('failed'), { stderr: 'execution error: User canceled. (-128)' });
          writeFileSync(bin, '#!/bin/sh\n'); // "installed"
          return { stdout: '', stderr: '' };
        }
        if (args[0] === 'system' && args[1] === 'status' && !started) throw new Error('not running');
        if (args[0] === 'system' && args[1] === 'start') started = true;
        if (args[0] === '--version') return { stdout: 'container CLI version 1.5.0', stderr: '' };
        return { stdout: '', stderr: '' };
      },
      async (url, sha256, dest) => {
        calls.push({ file: 'download', args: [url, sha256, dest] });
        writeFileSync(dest, 'pkg');
        return 3;
      },
    );
    return { tool, calls, bin };
  }

  it('installs from Apple’s signed installer, with macOS asking for the Mac password', async () => {
    const { tool, calls } = fake();
    expect((await tool.status()).state).toBe('missing');
    expect((await tool.status()).detail).toContain(NEEDS_TOOL);
    expect(tool.install().state).toBe('downloading');
    await tool.settle();
    expect(await tool.status()).toMatchObject({ state: 'ready', version: '1.5.0' });
    expect(calls[0]?.file).toBe('download');
    expect(calls[0]?.args.slice(0, 2)).toEqual([CONTAINER_TOOL.url, CONTAINER_TOOL.sha256]);
    expect(calls[1]?.file).toBe('/usr/sbin/pkgutil');
    const prompt = calls.find((c) => c.file === '/usr/bin/osascript');
    expect(prompt?.args[1]).toContain('/usr/sbin/installer -pkg');
    expect(prompt?.args[1]).toContain('with administrator privileges');
    // Then its services start (the first time it fetches its Linux kernel).
    expect(calls.some((c) => c.args.join(' ') === 'system start --enable-kernel-install')).toBe(true);
    // The downloaded installer doesn't stay around.
    expect(existsSync(join(dir, 'runtimes', 'container-installer'))).toBe(false);
  });

  it("refuses an installer that isn't Apple's, and says so when the owner cancels", async () => {
    const bad = fake({ signature: 'Status: no signature' });
    bad.tool.install();
    await bad.tool.settle();
    expect(await bad.tool.status()).toMatchObject({ state: 'error' });
    expect((await bad.tool.status()).detail).toContain("isn't signed and notarized by Apple");
    expect(bad.calls.some((c) => c.file === '/usr/bin/osascript')).toBe(false);

    const cancelled = fake({ cancel: true });
    cancelled.tool.install();
    await cancelled.tool.settle();
    expect((await cancelled.tool.status()).detail).toContain('You cancelled the password prompt');
  });

  it('the password prompt names the installer safely', () => {
    const s = adminInstallScript('/tmp/a "quoted" \\ path.pkg');
    expect(s).toContain('quoted form of "/tmp/a \\"quoted\\" \\\\ path.pkg"');
    expect(s.startsWith('do shell script "/usr/sbin/installer -pkg " & quoted form of')).toBe(true);
  });
});

// ── Native apps ─────────────────────────────────────────────────────────────

describe.skipIf(!boxed)('Apps with a window (native)', () => {
  it('installs, opens through its door on 127.0.0.1, keeps its data, and its box holds', async () => {
    makeApp(res);
    const { plan, done } = await install('test.board');
    expect(plan.steps.join('\n')).toContain('Opens in its own window');
    expect(plan.steps.join('\n')).toContain('serves its page only on this Mac (127.0.0.1), with no internet');
    expect(done.statusCode, done.body).toBe(201);
    expect(log.state.installed['test.board']).toMatchObject({
      status: 'ready',
      made: { app: ['test.board'] },
    });
    // Installing tried it once, then stopped it.
    expect((await appState('test.board')).running).toBe(false);

    const opened = await open('test.board');
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ name: 'Board', internet: false });
    expect(opened.body.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await fetch(opened.body.url);
    expect(await page.text()).toContain('Fake app');
    expect((await appState('test.board')).running).toBe(true);

    // Its own address for its links; a value made once, kept with its data.
    const env = (await (await fetch(`${opened.body.url}env`)).json()) as {
      url: string;
      made: string;
      home: string;
    };
    expect(env.url).toBe(opened.body.url.replace(/\/$/, ''));
    expect(env.made).toMatch(/^[0-9a-f]{64}$/);
    expect(env.home).toBe(join(dir, 'apps', 'test.board', 'data'));

    // The door: another name, another website, Offivelle Bots' cookies.
    const { outer, inner } = ports('test.board');
    expect(opened.body.url).toBe(`http://127.0.0.1:${outer}/`);
    expect((await raw(`${opened.body.url}health`, { host: `evil.example:${outer}` })).status).toBe(421);
    expect(
      (
        await raw(
          `${opened.body.url}api/notes`,
          { host: `127.0.0.1:${outer}`, origin: 'https://evil.example' },
          'POST',
          '{"text":"x"}',
        )
      ).status,
    ).toBe(403);
    const seen = JSON.parse(
      (
        await raw(`${opened.body.url}headers`, {
          host: `127.0.0.1:${outer}`,
          cookie: 'mw_admin=secret; theirs=1',
        })
      ).text,
    ) as { cookie?: string };
    expect(seen.cookie).toBe('theirs=1');

    // Its data: in its own folder.
    await fetch(`${opened.body.url}api/notes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'first' }),
    });
    expect(JSON.parse(readFileSync(join(dir, 'apps', 'test.board', 'data', 'notes.json'), 'utf8'))).toEqual([
      'first',
    ]);

    // The box: it listens on its own port only, reaches no other program here, can't read Offivelle Bots' data.
    const other: Server = createServer((s) => s.end()).listen(0, '127.0.0.1');
    await new Promise((r) => other.once('listening', r));
    const otherPort = (other.address() as { port: number }).port;
    const probe = (await (
      await fetch(
        `${opened.body.url}probe?listen=${otherPort + 1}&connect=${otherPort}&read=${join(dir, 'world.db')}`,
      )
    ).json()) as string[];
    other.close();
    expect(probe[0]).toContain('listen blocked');
    expect(probe[1]).toContain('connect blocked');
    expect(probe[2]).toContain('read blocked');
    // The app itself is on 127.0.0.1 only (not on this computer's other addresses).
    const lan = Object.values((await import('node:os')).networkInterfaces())
      .flat()
      .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
    if (lan)
      for (const p of [outer, inner]) {
        const reached = await new Promise<boolean>((resolve) => {
          const s = connect({ host: lan, port: p }, () => {
            s.destroy();
            resolve(true);
          });
          s.on('error', () => resolve(false));
        });
        expect(reached).toBe(false);
      }

    // Stop now; opening starts it again at the same address.
    await app.inject({ method: 'POST', url: '/v1/library/test.board/stop', headers: admin });
    expect((await appState('test.board')).running).toBe(false);
    await expect(fetch(opened.body.url)).rejects.toThrow();
    const again = await open('test.board');
    expect(again.body.url).toBe(opened.body.url);
    expect(await (await fetch(`${again.body.url}api/notes`)).json()).toEqual(['first']);
    expect(((await (await fetch(`${again.body.url}env`)).json()) as { made: string }).made).toBe(env.made);
  });

  it('stops by itself when nobody uses it — an open live connection counts as use', async () => {
    process.env.OFFIVELLE_APP_IDLE_MS = '700';
    makeApp(res);
    expect((await install('test.board')).done.statusCode).toBe(201);
    const { body } = await open('test.board');
    // A live connection (like an open window) keeps it going.
    const { outer } = ports('test.board');
    const sock = connect({ host: '127.0.0.1', port: outer });
    sock.write(
      `GET /live HTTP/1.1\r\nHost: 127.0.0.1:${outer}\r\nConnection: Upgrade\r\nUpgrade: echo\r\nCookie: mw_admin=secret; x=1\r\n\r\n`,
    );
    let got = '';
    sock.on('data', (d) => {
      got += d;
    });
    await until(() => got.includes('cookie='));
    expect(got).toContain('cookie=x=1\n'); // Offivelle Bots' cookie stayed out of the live connection too
    await new Promise((r) => setTimeout(r, 1500));
    expect((await appState('test.board')).running).toBe(true);
    sock.destroy();
    await until(async () => !(await appState('test.board')).running, 5000);
    await expect(fetch(body.url)).rejects.toThrow();
  }, 20_000);

  it('keeps work an app holds only in memory across stops', async () => {
    makeApp(res, { spec: { keep: { get: '/api/memory', put: '/api/memory' } } });
    expect((await install('test.board')).done.statusCode).toBe(201);
    const { body } = await open('test.board');
    await fetch(`${body.url}api/memory/add`, { method: 'POST', body: JSON.stringify({ text: 'sketch' }) });
    await app.inject({ method: 'POST', url: '/v1/library/test.board/stop', headers: admin });
    expect(readFileSync(join(dir, 'apps', 'test.board', 'data', 'saved-state.json'), 'utf8')).toContain(
      'sketch',
    );
    const again = await open('test.board');
    expect(await (await fetch(`${again.body.url}api/memory`)).json()).toEqual({ items: ['sketch'] });
  });

  it('backs up its data before an update, and removing it keeps the data unless asked', async () => {
    makeApp(res);
    expect((await install('test.board')).done.statusCode).toBe(201);
    const { body } = await open('test.board');
    await fetch(`${body.url}api/notes`, { method: 'POST', body: JSON.stringify({ text: 'keep me' }) });

    makeApp(res, { version: '1.1.0' });
    const update = await install('test.board');
    expect(update.done.statusCode, update.done.body).toBe(201);
    expect(log.state.installed['test.board']).toMatchObject({
      version: '1.1.0',
      previous: { version: '1.0.0' },
    });
    const backups = readdirSync(join(dir, 'apps', 'test.board', 'backups'));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^1\.0\.0-/);
    expect(
      readFileSync(join(dir, 'apps', 'test.board', 'backups', backups[0] as string, 'notes.json'), 'utf8'),
    ).toContain('keep me');

    // Removing keeps the data…
    const removed = (
      await app.inject({ method: 'DELETE', url: '/v1/library/test.board', headers: admin })
    ).json() as { kept: string[] };
    expect(removed.kept[0]).toContain(join(dir, 'apps', 'test.board', 'data'));
    expect(existsSync(join(dir, 'apps', 'test.board', 'data', 'notes.json'))).toBe(true);
    // …and installing it again picks up where it left off.
    expect((await install('test.board')).done.statusCode).toBe(201);
    const back = await open('test.board');
    expect(await (await fetch(`${back.body.url}api/notes`)).json()).toEqual(['keep me']);
    // Unless the owner says delete (even parts an app or a package left read-only go).
    const stuck = join(dir, 'apps', 'test.board', 'data', 'stuck');
    mkdirSync(stuck);
    writeFileSync(join(stuck, 'file'), 'x');
    chmodSync(stuck, 0o555);
    const gone = (
      await app.inject({ method: 'DELETE', url: '/v1/library/test.board?data=delete', headers: admin })
    ).json() as { kept: string[] };
    expect(gone.kept).toEqual([]);
    expect(existsSync(join(dir, 'apps', 'test.board'))).toBe(false);
  });

  it('an update that does not start puts the data back and keeps the version that worked', async () => {
    makeApp(res);
    expect((await install('test.board')).done.statusCode).toBe(201);
    const { body } = await open('test.board');
    await fetch(`${body.url}api/notes`, { method: 'POST', body: JSON.stringify({ text: 'safe' }) });

    makeApp(res, {
      version: '2.0.0',
      spec: { native: { runtime: 'node', entry: 'app.mjs', env: { PORT: '${port}', FAIL_START: '1' } } },
    });
    const broken = await install('test.board');
    expect(broken.done.statusCode).toBe(400);
    expect((broken.done.json() as { error: string }).error).toContain("didn't start");
    const item = log.state.installed['test.board'];
    expect(item?.version).toBe('1.0.0');
    expect(item?.error).toContain('The update to 2.0.0 failed');
    const data = join(dir, 'apps', 'test.board', 'data');
    expect(existsSync(join(data, 'migrated.txt'))).toBe(false);
    expect(readFileSync(join(data, 'notes.json'), 'utf8')).toContain('safe');
    // The version that worked still opens.
    const again = await open('test.board');
    expect(await (await fetch(`${again.body.url}api/notes`)).json()).toEqual(['safe']);
  });

  it('agents use it through its own tools, with the key the owner made, under the same rules', async () => {
    makeApp(res, {
      options: [{ key: 'agents_key', label: 'Key for agents', type: 'secret', help: 'Make it in the app' }],
      spec: {
        keyHelp: 'in Board, open Settings → Keys and make one for agents',
        mcp: {
          via: 'stdio',
          server: {
            runtime: 'node',
            command: 'fake-app-tools',
            self: true,
            env: { APP_URL: '${app.url}', APP_KEY: '${secret.agents_key}' },
            tools: { list_notes: { readOnly: true }, add_note: { access: 'ask' } },
          },
        },
      },
    });
    const { plan, done } = await install('test.board', { agents: ['ceo'] });
    expect(plan.steps.join('\n')).toContain('with a limited account you make for them');
    expect(done.statusCode, done.body).toBe(201);
    // No key yet: the owner sees why, and agents get nothing.
    expect(await appState('test.board')).toMatchObject({
      agents: 'needs-key',
      keys: [{ key: 'agents_key', label: 'Key for agents' }],
    });
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    expect((await ceo.list()).some((n) => n.startsWith('board__'))).toBe(false);

    // Only the owner adds keys.
    const adminMember = await invite('admin');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/library/test.board/keys',
          headers: adminMember,
          payload: { secrets: { agents_key: 'nope' } },
        })
      ).statusCode,
    ).toBe(403);
    const keyed = await app.inject({
      method: 'POST',
      url: '/v1/library/test.board/keys',
      headers: admin,
      payload: { secrets: { agents_key: 'k-123' } },
    });
    expect(keyed.statusCode, keyed.body).toBe(200);
    expect((keyed.json() as { tools: Array<{ name: string }> }).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['list_notes', 'add_note', 'probe']),
    );
    expect((await appState('test.board')).agents).toBe('ready');

    const names = await ceo.list();
    expect(names).toEqual(expect.arrayContaining(['board__list_notes', 'board__add_note']));
    const { body } = await open('test.board');
    await fetch(`${body.url}api/notes`, { method: 'POST', body: JSON.stringify({ text: 'from the owner' }) });
    expect(await ceo.call('board__list_notes')).toMatchObject({ text: 'notes: from the owner' });
    // Its tools reach the app's port and nothing else on this computer (here: Offivelle Bots' own).
    const other: Server = createServer((s) => s.end()).listen(0, '127.0.0.1');
    await new Promise((r) => other.once('listening', r));
    const probe = await ceo.call('board__probe', { port: (other.address() as { port: number }).port });
    other.close();
    expect(probe.text).toContain('connect blocked');
    // Every use is logged.
    const activity = (
      await app.inject({ method: 'GET', url: '/v1/library/test.board/activity', headers: admin })
    ).json() as { activity: Array<{ tool: string; outcome: string }> };
    expect(activity.activity.some((a) => a.tool === 'list_notes' && a.outcome === 'ran')).toBe(true);
  });

  it("agents can use an app's own MCP address with its key", async () => {
    makeApp(res, {
      options: [{ key: 'mcp_key', label: 'MCP key', type: 'secret' }],
      spec: {
        mcp: {
          via: 'http',
          path: '/mcp',
          headers: { Authorization: 'Bearer ${secret.mcp_key}' },
          tools: { count_notes: { readOnly: true } },
        },
      },
    });
    const { done } = await install('test.board', { agents: ['ceo'] }, { mcp_key: 'agents-key' });
    expect(done.statusCode, done.body).toBe(201);
    expect(log.state.installed['test.board']?.made.tools).toEqual(['count_notes']);
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    expect(await ceo.call('board__count_notes')).toMatchObject({ text: 'There are 0 notes.' });
  });

  it('only the owner opens an app', async () => {
    makeApp(res);
    expect((await install('test.board')).done.statusCode).toBe(201);
    for (const role of ['admin', 'viewer'])
      expect((await open('test.board', await invite(role))).status).toBe(403);
    expect((await open('test.board', host)).status).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/library/container-tool/install',
          headers: await invite('admin'),
        })
      ).statusCode,
    ).toBe(403);
    expect((await open('test.board')).status).toBe(200);
  });
});

// ── Bigger apps, in a container ─────────────────────────────────────────────

describe.skipIf(!boxed)('Apps with a window (container)', () => {
  it("says plainly when Apple's container tool is needed", async () => {
    makeContainerApp(res);
    const plan = await inspect({ catalogId: 'test.crm' });
    expect(plan.steps).toContain(NEEDS_TOOL);
    expect(plan.pinned).toBe(`docker.io/test/crm@${DIGEST.slice(0, 19)}…`);
    const done = await app.inject({
      method: 'POST',
      url: '/v1/library/install',
      headers: admin,
      payload: { planId: plan.planId },
    });
    expect(done.statusCode).toBe(400);
    expect((done.json() as { error: string }).error).toContain(NEEDS_TOOL);
  });

  it('runs only an image pinned by its digest', async () => {
    makeContainerApp(res, { type: 'inline' });
    expect((await inspect({ catalogId: 'test.crm' })).error).toContain('by digest');
  });

  it('pulls by digest, publishes on 127.0.0.1 only, keeps keys out of its command, no internet', async () => {
    const state = join(dir, 'fake-container');
    const bin = join(dir, 'container');
    writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CONTAINER}" "$@"\n`);
    chmodSync(bin, 0o755);
    process.env.OFFIVELLE_CONTAINER_BIN = bin;
    process.env.FAKE_CONTAINER_STATE = state;
    process.env.FAKE_APP = FAKE_APP;
    makeContainerApp(res);
    const plan = await inspect({ catalogId: 'test.crm' });
    expect(plan.steps).not.toContain(NEEDS_TOOL);
    expect(plan.steps.join('\n')).toContain('its own small Linux machine (up to 1 GB of memory)');
    const done = await app.inject({
      method: 'POST',
      url: '/v1/library/install',
      headers: admin,
      payload: { planId: plan.planId, secrets: { app_secret: 'sssh' } },
    });
    expect(done.statusCode, done.body).toBe(201);
    const { body } = await open('test.crm');
    expect(await (await fetch(body.url)).text()).toContain('Fake app in a container');
    const calls = readFileSync(join(state, 'calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as string[]);
    expect(calls).toContainEqual(['system', 'start', '--enable-kernel-install']);
    expect(calls).toContainEqual(['image', 'pull', `docker.io/test/crm@${DIGEST}`]);
    const run = calls.find((c) => c[0] === 'run') as string[];
    const { inner } = ports('test.crm');
    expect(run).toEqual(expect.arrayContaining(['--publish', `127.0.0.1:${inner}:8080`]));
    expect(run).toEqual(expect.arrayContaining(['--network', 'offivelle-offline', '--memory', '1G']));
    expect(run).toEqual(
      expect.arrayContaining(['--volume', `${join(dir, 'apps', 'test.crm', 'data', 'db')}:/var/lib/crm`]),
    );
    expect(run.at(-1)).toBe(`docker.io/test/crm@${DIGEST}`);
    expect(run.join(' ')).not.toContain('sssh');
    expect(existsSync(join(dir, 'apps', 'test.crm', 'run.env'))).toBe(false);
    const env = JSON.parse(readFileSync(join(state, 'c-offivelle-test-crm.env'), 'utf8')) as Record<
      string,
      string
    >;
    expect(env).toMatchObject({ APP_SECRET: 'sssh', APP_URL: body.url.replace(/\/$/, '') });
    expect(calls).toContainEqual(['network', 'create', '--internal', 'offivelle-offline']);

    await app.inject({ method: 'POST', url: '/v1/library/test.crm/stop', headers: admin });
    await expect(fetch(body.url)).rejects.toThrow();
    const removed = (
      await app.inject({ method: 'DELETE', url: '/v1/library/test.crm', headers: admin })
    ).json() as {
      kept: string[];
    };
    expect(Array.isArray(removed.kept)).toBe(true);
    const after = readFileSync(join(state, 'calls.jsonl'), 'utf8');
    expect(after).toContain(JSON.stringify(['image', 'delete', `docker.io/test/crm@${DIGEST}`]));
  });
});
