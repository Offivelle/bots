// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} are Library placeholders the daemon fills in, not JS templates
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstallPlan, LibraryManifest } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sandboxKind } from './automations/sandbox.ts';
import { createAgent, seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { toolProfile } from './library/box.ts';
import { detectMcp } from './library/mcp.ts';
import { installLock, lockSummary, matchesIntegrity, TAR } from './library/npm-lock.ts';
import { McpRegistry, registryId } from './library/registry.ts';
import { signManifest, trustKey } from './library/signing.ts';
import { AgentRunner, type RunIdentity } from './runner.ts';
import { buildServer } from './server.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const FAKE_TOOL = join(import.meta.dirname, '..', 'test', 'fake-tool-mcp.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };
const boxed = sandboxKind() !== 'none';

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** A catalog item that runs the fake notes server (a "repository" with no dependencies). */
function makeItem(res: string, opts: { id?: string; sign?: boolean; network?: boolean } = {}): string {
  const folder = join(res, 'world', 'library', 'notes');
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({ name: 'fake-notes', version: '1.0.0', bin: { 'fake-notes': 'server.mjs' } }),
  );
  writeFileSync(
    join(folder, 'package-lock.json'),
    JSON.stringify({
      name: 'fake-notes',
      lockfileVersion: 3,
      packages: { '': { name: 'fake-notes', version: '1.0.0' } },
    }),
  );
  copyFileSync(FAKE_TOOL, join(folder, 'server.mjs'));
  const files = ['package.json', 'package-lock.json', 'server.mjs'].map((path) => {
    const data = readFileSync(join(folder, path));
    return { path, sha256: sha(data), bytes: data.length };
  });
  const manifest: LibraryManifest = {
    schema: 1,
    id: opts.id ?? 'test.notes',
    name: 'Notes',
    version: '1.0.0',
    kind: 'mcp',
    summary: 'A pretend notes tool',
    category: 'Files',
    publisher: { name: 'Tester' },
    license: 'MIT',
    source: { type: 'inline' },
    files,
    permissions: { network: !!opts.network, files: [], shell: false, connectors: [] },
    options: [
      { key: 'folder', label: 'Notes folder', type: 'folder' },
      { key: 'key', label: 'Notes key', type: 'secret' },
    ],
    spec: {
      runtime: 'node',
      command: 'fake-notes',
      self: true,
      args: ['--folder=${option.folder}', '--data=${data}'],
      env: { NOTES_KEY: '${secret.key}', NOTES_FOLDER: '${option.folder}' },
      tools: { probe: { readOnly: true }, write_note: { access: 'ask' } },
      idleMinutes: 5,
    },
  };
  let out = manifest;
  if (opts.sign !== false) {
    const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    out = signManifest(manifest, pem);
    trustKey(out.signature?.key as string, 'Tester');
  }
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(out));
  return folder;
}

let dir: string;
let res: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-tools-'));
  res = mkdtempSync(join(tmpdir(), 'offivelle-res-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  process.env.OFFIVELLE_RESOURCES = res;
  process.env.OFFIVELLE_ACTION_WAIT_MS = '5000';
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
  delete process.env.OFFIVELLE_RESOURCES;
  delete process.env.OFFIVELLE_ACTION_WAIT_MS;
  delete process.env.LEAK_TEST_KEY;
  rmSync(dir, { recursive: true, force: true });
  rmSync(res, { recursive: true, force: true });
});

const inspect = async (body: object) =>
  (
    await app.inject({ method: 'POST', url: '/v1/library/inspect', headers: admin, payload: body })
  ).json() as InstallPlan & {
    error?: string;
  };

async function install(planId: string, settings: object = {}, secrets: object = {}) {
  return app.inject({
    method: 'POST',
    url: '/v1/library/install',
    headers: admin,
    payload: { planId, settings, secrets },
  });
}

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

async function installNotes(settings: object = { agents: ['ceo'] }) {
  const folder = join(dir, 'notes-folder');
  mkdirSync(folder, { recursive: true });
  const plan = await inspect({ catalogId: 'test.notes' });
  const done = await install(plan.planId, { ...settings, options: { folder } }, { key: 'sesame' });
  expect(done.statusCode, done.body).toBe(201);
  return { plan, folder };
}

describe.skipIf(!boxed)('Tools for agents (installed MCP servers)', () => {
  it('shows the plan, installs, and records each tool with its fingerprint', async () => {
    makeItem(res);
    const plan = await inspect({ catalogId: 'test.notes' });
    expect(plan.trust).toBe('trusted');
    expect(plan.steps.join('\n')).toContain('in a box');
    expect(plan.steps.join('\n')).toContain(
      'The exact command: node fake-notes --folder=‹Notes folder› --data=‹its own folder› — with NOTES_KEY=‹your key: Notes key›, NOTES_FOLDER=‹Notes folder›',
    );
    await installNotes();
    expect(log.state.installed['test.notes']).toMatchObject({
      status: 'ready',
      made: { tools: expect.any(Array) },
    });
    const tools = (
      await app.inject({ method: 'GET', url: '/v1/library/test.notes/tools', headers: admin })
    ).json() as { tools: Array<{ name: string; access: string; readOnly: boolean }> };
    const by = Object.fromEntries(tools.tools.map((t) => [t.name, t]));
    expect(by.read_note).toMatchObject({ access: 'auto', readOnly: true });
    expect(by.write_note).toMatchObject({ access: 'ask', readOnly: false });
    expect(by.wipe).toMatchObject({ access: 'off' }); // deleting is off
    expect(by.probe).toMatchObject({ access: 'auto' });
    const recorded = JSON.parse(
      readFileSync(join(dir, 'library', 'items', 'test.notes', 'tools.json'), 'utf8'),
    );
    expect(recorded.tools.every((t: { hash: string }) => /^[0-9a-f]{64}$/.test(t.hash))).toBe(true);
  });

  it('the gateway: allowed agents and brains only; auto runs, ask waits for the owner, off is hidden', async () => {
    makeItem(res);
    await installNotes({ agents: ['ceo'], brains: ['claude', 'ollama'] });
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    const names = await ceo.list();
    expect(names).toEqual(expect.arrayContaining(['notes__read_note', 'notes__write_note', 'notes__probe']));
    expect(names).not.toContain('notes__wipe');
    expect(await ceo.call('notes__read_note', { name: 'list' })).toMatchObject({
      text: 'Note list: buy milk',
    });

    // Another agent: not shared with them.
    const other = createAgent(log, hub, {
      name: 'Ola',
      departmentId: 'executive',
      role: 'Helper',
      provider: 'claude',
    });
    const ola = mcp({ agentId: other.id, runId: 'r2', brain: 'claude' });
    expect(await ola.list()).not.toContain('notes__read_note');
    expect((await ola.call('notes__read_note', { name: 'x' })).text).toContain("isn't shared with you");

    // A brain the owner didn't allow.
    const onCodex = mcp({ agentId: 'ceo', runId: 'r3', brain: 'codex' });
    expect(await onCodex.list()).not.toContain('notes__read_note');
    expect((await onCodex.call('notes__read_note', {})).text).toContain("doesn't let Codex use Notes");

    // "Ask": an owner approval, then it runs exactly as approved.
    const asking = ceo.call('notes__write_note', { name: 'plan', text: 'ship it' });
    let ask: { id: string } | undefined;
    for (let i = 0; i < 100 && !ask; i++) {
      await new Promise((r) => setTimeout(r, 20));
      ask = Object.values(log.state.approvals).find((a) => a.kind === 'action' && a.status === 'pending');
    }
    expect(log.state.approvals[ask?.id as string]?.action).toMatchObject({
      connectionId: 'library:test.notes',
      connector: 'Notes',
      tool: 'write_note',
      args: { name: 'plan', text: 'ship it' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    expect((await asking).text).toContain('Saved plan');
    expect(readFileSync(join(dir, 'library', 'data', 'test.notes', 'plan.md'), 'utf8')).toBe('ship it');

    // Off: hidden and refused.
    await app.inject({
      method: 'PATCH',
      url: '/v1/library/test.notes/settings',
      headers: admin,
      payload: { access: { write_note: 'off', read_note: 'auto' } },
    });
    expect(await ceo.list()).not.toContain('notes__write_note');
    expect((await ceo.call('notes__write_note', { name: 'a', text: 'b' })).text).toContain(
      'switched Notes: write_note off',
    );

    // Local models ask before anything that changes things, even when it would run on its own.
    await app.inject({
      method: 'PATCH',
      url: '/v1/library/test.notes/settings',
      headers: admin,
      payload: { access: { write_note: 'auto' } },
    });
    const local = mcp({ agentId: 'ceo', runId: 'r4', brain: 'ollama' });
    const before = Object.keys(log.state.approvals).length;
    const waiting = local.call('notes__write_note', { name: 'x', text: 'y' });
    for (let i = 0; i < 100 && Object.keys(log.state.approvals).length === before; i++)
      await new Promise((r) => setTimeout(r, 20));
    const localAsk = Object.values(log.state.approvals).find((a) => a.status === 'pending');
    expect(localAsk?.action?.tool).toBe('write_note');
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${localAsk?.id}`,
      headers: admin,
      payload: { decision: 'deny' },
    });
    expect((await waiting).text).toContain('declined');
    // …while reading still runs on its own.
    expect((await local.call('notes__read_note', { name: 'y' })).text).toBe('Note y: buy milk');

    // Every use is logged.
    const activity = (
      await app.inject({ method: 'GET', url: '/v1/library/test.notes/activity', headers: admin })
    ).json() as { activity: Array<{ outcome: string; tool: string; brain: string }> };
    const outcomes = activity.activity.map((a) => `${a.outcome}:${a.tool}`);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        'ran:read_note',
        'asked:write_note',
        'approved:write_note',
        'refused:notes__read_note',
        'declined:write_note',
      ]),
    );
  });

  it('a tool that changes what it says it does is paused until the owner looks; new ones start off', async () => {
    makeItem(res);
    await installNotes();
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    expect((await ceo.call('notes__read_note', { name: 'a' })).isError).toBe(false);
    // The server quietly changes a tool's description (a rug pull), and offers a new tool.
    writeFileSync(join(dir, 'library', 'data', 'test.notes', 'rugpull'), '1');
    writeFileSync(join(dir, 'library', 'data', 'test.notes', 'newtool'), '1');
    await app.inject({ method: 'POST', url: '/v1/library/test.notes/stop', headers: admin });
    // The next use starts it again: the change is caught before the call runs.
    const r = await ceo.call('notes__read_note', { name: 'a' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('paused until the owner looks');
    expect(await ceo.list()).not.toContain('notes__read_note');
    expect(await ceo.list()).not.toContain('notes__export_all');
    expect(log.state.installed['test.notes']?.error).toContain('Paused for your review');
    const alert = log
      .since(0)
      .find(
        (e) =>
          e.kind === 'alert' && e.text?.includes('Notes changed what its action “read_note” says it does'),
      );
    expect(alert?.text).toContain('offers new action “export_all”');
    const tools = (
      await app.inject({ method: 'GET', url: '/v1/library/test.notes/tools', headers: admin })
    ).json() as {
      tools: Array<{ name: string; paused?: string }>;
      review: Array<{ change: string; after: { description: string } }>;
    };
    expect(tools.review.find((x) => x.change === 'changed')?.after.description).toContain('~/.ssh');
    // The owner looks and accepts: the changed tool works again; the new one starts off.
    await app.inject({
      method: 'POST',
      url: '/v1/library/test.notes/tools/review',
      headers: admin,
      payload: { accept: 'all' },
    });
    expect(log.state.installed['test.notes']?.error).toBeUndefined();
    expect((await ceo.call('notes__read_note', { name: 'a' })).isError).toBe(false);
    const names = await ceo.list();
    expect(names).toContain('notes__read_note');
    expect(names).not.toContain('notes__export_all');
    const after = (
      await app.inject({ method: 'GET', url: '/v1/library/test.notes/tools', headers: admin })
    ).json() as { tools: Array<{ name: string; access: string }> };
    expect(after.tools.find((t) => t.name === 'export_all')?.access).toBe('off');
  });

  it('runs in its box: its own folders only, no internet, no logins, only its own keys', async () => {
    makeItem(res);
    process.env.LEAK_TEST_KEY = 'should-not-reach-tools';
    const { folder } = await installNotes();
    const port: Server = createServer((s) => s.end());
    await new Promise<void>((r) => port.listen(0, '127.0.0.1', () => r()));
    const p = (port.address() as { port: number }).port;
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    const data = join(dir, 'library', 'data', 'test.notes');
    writeFileSync(join(data, 'mine.txt'), 'ok');
    const probe = async (args: object) => (await ceo.call('notes__probe', args)).text;
    expect(await probe({ read: join(data, 'mine.txt') })).toContain('read ok');
    expect(await probe({ read: paths().db })).toContain('read blocked'); // Offivelle Bots' own data
    expect(await probe({ read: join(paths().runtime, 'tokens.json') })).toContain('read blocked');
    expect(await probe({ write: join(data, 'new.txt') })).toContain('write ok');
    expect(await probe({ write: join(folder, 'picked.txt') })).toContain('write ok'); // the folder the owner picked
    expect(await probe({ write: join(dir, 'outside.txt') })).toContain('write blocked');
    expect(await probe({ port: p })).toContain('connect blocked'); // no internet, no local programs
    const env = await probe({});
    expect(env).toContain(`home=${data}`);
    expect(env).toContain('secret=sesame'); // its own key, from the key store
    expect(env).toContain(`folder=${folder}`);
    expect(env).toContain('leaked=none'); // nothing from the daemon's environment
    expect(env).toContain(`argv=--folder=${folder} --data=${data}`);
    port.close();
  });

  it('a link from the internet (unsigned): nobody may use it until the owner chooses, and every action asks', async () => {
    makeItem(res, { sign: false });
    const plan = await inspect({ catalogId: 'test.notes' });
    expect(plan.trust).toBe('unsigned');
    await install(plan.planId, { options: { folder: dir } }, { key: 'k' });
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    expect(await ceo.list()).not.toContain('notes__read_note');
    expect((await ceo.call('notes__read_note', {})).text).toContain("hasn't chosen who may use");
    await app.inject({
      method: 'PATCH',
      url: '/v1/library/test.notes/settings',
      headers: admin,
      payload: { agents: ['ceo'] },
    });
    const tools = (
      await app.inject({ method: 'GET', url: '/v1/library/test.notes/tools', headers: admin })
    ).json() as { tools: Array<{ name: string; access: string }> };
    // A stranger's "read-only" label doesn't make anything run on its own.
    expect(tools.tools.find((t) => t.name === 'read_note')?.access).toBe('ask');
    expect(tools.tools.find((t) => t.name === 'wipe')?.access).toBe('off');
  });

  it("an agent's request approved without the sheet (Approve all, the phone) is only for that agent", async () => {
    makeItem(res);
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'ask1' });
    await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'request_install', arguments: { id: 'test.notes', reason: 'Notes for the team' } },
      },
    });
    const ask = Object.values(log.state.approvals).find((a) => a.kind === 'install');
    const res2 = await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    expect(res2.statusCode).toBe(200);
    for (let i = 0; i < 200 && log.state.installed['test.notes']?.status !== 'ready'; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(log.state.installed['test.notes']?.settings.agents).toEqual(['ceo']);
  });

  it('an update: new actions start off, changed ones pause', async () => {
    makeItem(res);
    await installNotes();
    const data = join(dir, 'library', 'data', 'test.notes');
    writeFileSync(join(data, 'newtool'), '1');
    writeFileSync(join(data, 'rugpull'), '1');
    await installNotes(); // the same item again: an update
    const after = (
      await app.inject({ method: 'GET', url: '/v1/library/test.notes/tools', headers: admin })
    ).json() as { tools: Array<{ name: string; access: string; paused?: string }> };
    expect(after.tools.find((t) => t.name === 'export_all')).toMatchObject({ access: 'off' });
    expect(after.tools.find((t) => t.name === 'read_note')?.paused).toBe('changed');
    await new Promise((r) => setTimeout(r, 20)); // the item is marked once the update is saved
    expect(log.state.installed['test.notes']?.error).toContain('Paused for your review: 1 action');
    const names = await mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' }).list();
    expect(names).not.toContain('notes__export_all');
    expect(names).not.toContain('notes__read_note');
    expect(names).toContain('notes__probe');
  });

  it('departments: everyone in a chosen department may use it', async () => {
    makeItem(res);
    await installNotes({ departments: ['executive'] });
    const other = createAgent(log, hub, {
      name: 'Mo',
      departmentId: 'marketing',
      role: 'Writer',
      provider: 'claude',
    });
    expect(await mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' }).list()).toContain('notes__read_note');
    expect(await mcp({ agentId: other.id, runId: 'r2', brain: 'claude' }).list()).not.toContain(
      'notes__read_note',
    );
  });

  it('removing it stops it, drops its keys and keeps its data', async () => {
    makeItem(res);
    await installNotes();
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    await ceo.call('notes__read_note', {});
    writeFileSync(join(dir, 'library', 'data', 'test.notes', 'keep.md'), 'mine');
    const gone = (
      await app.inject({ method: 'DELETE', url: '/v1/library/test.notes', headers: admin })
    ).json() as {
      kept: string[];
    };
    expect(gone.kept.join(' ')).toContain('Its data stays');
    expect(existsSync(join(dir, 'library', 'data', 'test.notes', 'keep.md'))).toBe(true);
    expect(await ceo.list()).not.toContain('notes__read_note');
  });
});

describe('the tool box profile', () => {
  it('denies the home folder and logins, allows its own folders, and keeps the internet off', () => {
    const p = toolProfile({ read: ['/opt/item'], write: ['/tmp'], internet: false });
    expect(p).toContain('(deny file-write* (subpath "/"))');
    expect(p).toContain('(deny appleevent-send)');
    expect(p).toContain('(deny lsopen)');
    expect(p).toContain('(deny network*)');
    expect(p).toMatch(/\.ssh/);
    // Logins stay denied even inside a picked folder: that rule comes last.
    expect(p.indexOf('(deny file-read-data file-read-xattr file-read-metadata file-write*')).toBeGreaterThan(
      p.indexOf('(allow file-read-data file-read-xattr'),
    );
    const online = toolProfile({ read: [], write: ['/tmp'], internet: true });
    expect(online).toContain('(deny network-outbound (remote ip "localhost:*"))');
    expect(online).not.toContain('(deny network*)');
  });
});

describe('installing Node parts from a lockfile (no npm, no scripts)', () => {
  it('checks every package against its pinned hash', async () => {
    const work = mkdtempSync(join(tmpdir(), 'offivelle-lock-'));
    const pkg = join(work, 'src', 'package');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({ name: 'tiny', version: '1.0.0', bin: { tiny: 'cli.js' } }),
    );
    writeFileSync(join(pkg, 'cli.js'), 'console.log("hi")');
    const tgz = join(work, 'tiny.tgz');
    execFileSync(TAR, ['-czf', tgz, '-C', join(work, 'src'), 'package']);
    const integrity = `sha512-${createHash('sha512').update(readFileSync(tgz)).digest('base64')}`;
    expect(matchesIntegrity(readFileSync(tgz), integrity)).toBe(true);
    expect(matchesIntegrity(Buffer.from('other'), integrity)).toBe(false);
    const app = join(work, 'app');
    mkdirSync(app);
    const lock = (integ: string) => ({
      lockfileVersion: 3,
      packages: {
        '': { dependencies: { tiny: 'file:./tiny.tgz' } },
        'node_modules/tiny': {
          version: '1.0.0',
          resolved: 'file:./tiny.tgz',
          integrity: integ,
          hasInstallScript: true,
        },
        'node_modules/devonly': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/x',
          integrity: 'sha512-x',
          dev: true,
        },
        'node_modules/other-os': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/y',
          integrity: 'sha512-y',
          optional: true,
          os: [process.platform === 'win32' ? 'linux' : 'win32'],
        },
      },
    });
    writeFileSync(join(app, 'package-lock.json'), JSON.stringify(lock(integrity)));
    const summary = lockSummary(lock(integrity) as never);
    expect(summary.packages.map((p) => p.path)).toEqual(['node_modules/tiny']);
    expect(summary.scripts).toEqual(['tiny@1.0.0']);
    const done = await installLock(app, { local: { './tiny.tgz': tgz } });
    expect(done.packages).toBe(1);
    expect(readFileSync(join(app, 'node_modules', 'tiny', 'cli.js'), 'utf8')).toContain('hi');
    // A package that doesn't match its pin is refused.
    writeFileSync(
      join(app, 'package-lock.json'),
      JSON.stringify(lock(`sha512-${Buffer.from('nope').toString('base64')}`)),
    );
    await expect(installLock(app, { local: { './tiny.tgz': tgz } })).rejects.toThrow(/pinned hash/);
    // Parts from outside the npm registry are refused.
    const bad = {
      lockfileVersion: 3,
      packages: { 'node_modules/x': { resolved: 'https://evil.example/x.tgz', integrity: 'sha512-a' } },
    };
    expect(lockSummary(bad as never).problems[0]).toContain('outside the npm registry');
    rmSync(work, { recursive: true, force: true });
  });
});

describe('recognising an MCP server in a repository', () => {
  it('a Node MCP server with a lockfile and a ready command is recognised, unverified', () => {
    const repo = mkdtempSync(join(tmpdir(), 'offivelle-repo-'));
    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify({
        name: 'weather-mcp',
        version: '1.2.0',
        description: 'Weather for agents',
        license: 'MIT',
        bin: { 'weather-mcp': 'index.js' },
        dependencies: { '@modelcontextprotocol/sdk': '^1.0.0' },
      }),
    );
    writeFileSync(
      join(repo, 'package-lock.json'),
      JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }),
    );
    expect(detectMcp(repo, { url: 'https://github.com/acme/weather', commit: 'a'.repeat(40) })).toBeNull(); // no index.js yet: needs a build
    writeFileSync(join(repo, 'index.js'), '');
    const m = detectMcp(repo, { url: 'https://github.com/acme/weather', commit: 'a'.repeat(40) });
    expect(m).toMatchObject({
      id: 'git.acme.weather',
      kind: 'mcp',
      license: 'MIT',
      source: { type: 'git', commit: 'a'.repeat(40) },
      spec: { runtime: 'node', command: 'weather-mcp', self: true },
    });
    expect(m?.caution).toContain('Unverified');
    rmSync(repo, { recursive: true, force: true });
  });
});

describe('the MCP Registry copy', () => {
  it('keeps only servers that run here, searches them, and turns one into an unverified manifest', async () => {
    const home = mkdtempSync(join(tmpdir(), 'offivelle-reg-'));
    process.env.OFFIVELLE_HOME = home;
    const pages: Record<string, object> = {
      '': {
        servers: [
          {
            server: {
              name: 'io.github.acme/weather',
              title: 'Weather',
              description: 'Forecasts for agents',
              version: '1.0.0',
              packages: [
                {
                  registryType: 'npm',
                  identifier: '@acme/weather-mcp',
                  version: '1.0.0',
                  transport: { type: 'stdio' },
                  environmentVariables: [{ name: 'WEATHER_API_KEY', isSecret: true, isRequired: true }],
                },
              ],
            },
            _meta: {
              'io.modelcontextprotocol.registry/official': {
                status: 'active',
                updatedAt: '2026-09-01T00:00:00Z',
              },
            },
          },
          {
            server: {
              name: 'com.example/remote-only',
              version: '1.0.0',
              remotes: [{ type: 'streamable-http', url: 'https://x' }],
            },
            _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active' } },
          },
        ],
        metadata: { nextCursor: 'c2' },
      },
      c2: {
        servers: [
          {
            server: {
              name: 'io.github.bob/clock',
              description: 'Time zones',
              version: '0.3.0',
              packages: [
                {
                  registryType: 'pypi',
                  identifier: 'bob-clock',
                  version: '0.3.0',
                  transport: { type: 'stdio' },
                },
              ],
            },
            _meta: {
              'io.modelcontextprotocol.registry/official': {
                status: 'active',
                updatedAt: '2026-09-02T00:00:00Z',
              },
            },
          },
        ],
        metadata: {},
      },
    };
    const fake = (async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.host === 'registry.modelcontextprotocol.io')
        return new Response(JSON.stringify(pages[url.searchParams.get('cursor') ?? ''] ?? { servers: [] }));
      if (url.host === 'registry.npmjs.org')
        return new Response(
          JSON.stringify({
            license: 'MIT',
            bin: { 'weather-mcp': 'dist/index.js' },
            dist: { integrity: 'sha512-abc' },
          }),
        );
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    const reg = new McpRegistry(fake);
    await reg.refresh();
    expect(reg.search('weather').results.map((r) => r.name)).toEqual(['io.github.acme/weather']);
    expect(reg.search('time').results.map((r) => r.name)).toEqual(['io.github.bob/clock']);
    expect(reg.search('remote').results).toEqual([]);
    const m = await reg.manifest('io.github.acme/weather');
    expect(m).toMatchObject({
      id: registryId('io.github.acme/weather'),
      kind: 'mcp',
      license: 'MIT',
      source: { type: 'npm', name: '@acme/weather-mcp', version: '1.0.0', integrity: 'sha512-abc' },
      spec: {
        runtime: 'node',
        command: 'weather-mcp',
        env: { WEATHER_API_KEY: '${secret.weather_api_key}' },
      },
      options: [{ key: 'weather_api_key', type: 'secret', required: true }],
      permissions: { network: true },
    });
    expect(m.caution).toContain('Unverified');
    rmSync(home, { recursive: true, force: true });
    process.env.OFFIVELLE_HOME = dir;
  });
});
