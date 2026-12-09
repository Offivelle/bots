import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAgent, seedCompany } from './company.ts';
import { COMPUTER_TOOLS } from './computer/computers.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

/** A bot's own computer: a separate machine with a browser, started when used, watched and taken over. */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const FAKE_CONTAINER = join(import.meta.dirname, '..', 'test', 'fake-box-runtime.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-computer-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  process.env.OFFIVELLE_ACTION_WAIT_MS = '5000';
  process.env.FAKE_CONTAINER_DIR = join(dir, 'containers');
  process.env.OFFIVELLE_BOX_RUNTIME = `${process.execPath} ${FAKE_CONTAINER}`;
  process.env.OFFIVELLE_BOX_IMAGE_DIR = join(import.meta.dirname, '..', '..', '..', 'computer', 'image');
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  app = await buildServer(log, hub, tokens, runner);
});

afterEach(async () => {
  runner.stopAll();
  await app.close(); // stops every computer
  hub.close();
  log.close();
  for (const k of [
    'OFFIVELLE_ACTION_WAIT_MS',
    'FAKE_CONTAINER_DIR',
    'OFFIVELLE_BOX_RUNTIME',
    'OFFIVELLE_BOX_IMAGE_DIR',
    'OFFIVELLE_BOX_MAX',
    'OFFIVELLE_BOX_IMAGE',
    'FAKE_CONTAINER_RUN_FAILS',
  ])
    delete process.env[k];
  rmSync(dir, { recursive: true, force: true });
});

const give = (id: string, computer: '' | 'box' | 'box-ask' = 'box') =>
  app.inject({ method: 'PATCH', url: `/v1/agents/${id}`, headers: admin, payload: { computer } });
const status = async () =>
  (await app.inject({ method: 'GET', url: '/v1/computers?fresh=1', headers: admin })).json() as {
    runtime: { ok: boolean; name?: string; detail: string };
    agents: Record<string, { state: string; detail: string; view?: string; takenOver?: boolean }>;
  };
const act = (id: string, action: string) =>
  app.inject({ method: 'POST', url: `/v1/agents/${id}/computer`, headers: admin, payload: { action } });
function bot(agentId: string) {
  const token = runner.tokens.issue({ agentId, runId: `run-${agentId}`, brain: 'claude' });
  const post = async (method: string, params: object) =>
    (
      await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      })
    ).json() as {
      result: {
        tools?: Array<{ name: string; description: string }>;
        content?: Array<{ type: string; text?: string; data?: string }>;
        isError?: boolean;
      };
    };
  return {
    tools: async () =>
      ((await post('tools/list', {})).result.tools ?? []).filter((t) => t.name.startsWith('computer__')),
    call: async (name: string, args: object = {}) => {
      const r = (await post('tools/call', { name: `computer__${name}`, arguments: args })).result;
      return {
        text: r.content?.[0]?.text ?? '',
        images: (r.content ?? []).filter((c) => c.type === 'image'),
        isError: !!r.isError,
      };
    },
  };
}
const ran = (what: string) =>
  readFileSync(join(dir, 'containers', 'log.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as string[])
    .filter((a) => a[0] === what);
const pending = () =>
  Object.values(log.state.approvals).filter((a) => a.kind === 'action' && a.status === 'pending');
const untilAsked = async () => {
  for (let i = 0; i < 200 && pending().length === 0; i++) await new Promise((r) => setTimeout(r, 20));
  return pending()[0];
};

describe('a bot’s own computer', () => {
  it('is off for everyone until the owner gives a bot one; then the bot gets its browser’s actions', async () => {
    const ceo = bot('ceo');
    expect(await ceo.tools()).toEqual([]);
    expect((await ceo.call('browser_navigate', { url: 'https://example.com' })).text).toContain(
      'has not given you a computer of your own',
    );
    expect((await act('ceo', 'start')).statusCode).toBe(409);
    expect((await status()).agents).toEqual({});

    expect((await give('ceo')).statusCode).toBe(204);
    const tools = await ceo.tools();
    expect(tools.map((t) => t.name)).toEqual(COMPUTER_TOOLS.map((t) => `computer__${t.name}`));
    expect(tools[0]?.description).toContain('a separate machine with a browser, nothing of the owner');
    // Nothing runs dangerous code in the page or reaches for files.
    expect(tools.map((t) => t.name).join(' ')).not.toMatch(/evaluate|run_code|upload|drop/);
    expect(await status()).toMatchObject({
      runtime: { ok: true },
      agents: { ceo: { state: 'off' } },
    });
  });

  it('starts when first used: built once, both doors on this computer only, nothing of the owner’s inside', async () => {
    await give('ceo');
    const ceo = bot('ceo');
    const page = await ceo.call('browser_navigate', { url: 'https://bakery.example/prices' });
    expect(page.isError).toBe(false);
    expect(page.text).toContain('Sourdough 4.50');
    // What a website says is outside content: fenced, and the run is marked.
    expect(page.text).toMatch(/outside|untrusted/i);

    expect(ran('build')).toHaveLength(1);
    const run = ran('run')[0] as string[];
    const published = run.flatMap((a, i) => (a === '--publish' ? [run[i + 1] as string] : []));
    expect(published).toHaveLength(2);
    expect(published.every((p) => p.startsWith('127.0.0.1:'))).toBe(true);
    const volumes = run.flatMap((a, i) => (a === '--volume' ? [run[i + 1] as string] : []));
    expect(volumes.every((v) => v.startsWith(join(dir, 'computers', 'ceo')))).toBe(true);
    expect(run).toEqual(expect.arrayContaining(['--memory', '2g', '--rm', '--detach']));
    expect(run.join(' ')).not.toContain('--privileged');

    // A second action uses the running machine; a screenshot arrives as a picture.
    const shot = await ceo.call('browser_take_screenshot', { scale: 'css' });
    expect(shot.images).toHaveLength(1);
    expect(ran('run')).toHaveLength(1);

    // The owner watches through a guarded door: the page opens, another website gets nothing.
    const s = (await status()).agents.ceo;
    expect(s).toMatchObject({ state: 'ready' });
    const view = new URL(s?.view as string);
    expect(view.searchParams.get('view_only')).toBe('1');
    const seen = await fetch(view);
    expect(await seen.text()).toContain('watching');
    const other = await fetch(view, { headers: { origin: 'https://evil.example' } });
    expect(other.status).toBe(403);
    // The machine's own two ports are on this computer too: without this start's key they answer
    // nobody (another program here, or a website open in the owner's browser, gets nothing).
    for (const p of published) {
      const port = p.split(':')[1];
      const direct = await fetch(`http://127.0.0.1:${port}/vnc.html`);
      expect(direct.status, `port ${port}`).toBe(401);
      const guess = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-box-key': 'a-guess' },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"browser_navigate","arguments":{"url":"https://evil.example"}}}',
      });
      expect(guess.status).toBe(401);
    }
    // The key is in nothing the owner's browser or an agent is given.
    const key = run.flatMap((a, i) =>
      a === '--env' && run[i + 1]?.startsWith('BOX_KEY=') ? [(run[i + 1] as string).slice(8)] : [],
    )[0] as string;
    expect(key.length).toBeGreaterThan(30);
    expect(JSON.stringify(await status())).not.toContain(key);
    expect(JSON.stringify(log.state)).not.toContain(key);
    // A visitor cannot bring a key of their own through the guarded door either.
    const smuggled = await fetch(view, { headers: { 'x-box-key': 'a-guess' } });
    expect(await smuggled.text()).toContain('watching');

    // Switched off by the owner: the machine is removed.
    expect((await act('ceo', 'stop')).json()).toMatchObject({ state: 'off' });
    expect(ran('rm').at(-1)).toEqual(['rm', '--force', 'offivelle-computer-ceo']);
    await expect(fetch(view)).rejects.toThrow();
  });

  it('looking is free; with “ask first” on, clicking and typing wait for the owner, who sees exactly what', async () => {
    await give('ceo');
    const ceo = bot('ceo');
    expect((await ceo.call('browser_navigate', { url: 'https://bakery.example' })).text).toContain('Prices');
    expect(pending()).toEqual([]);
    // With "ask first" on, reading the page is still free, and going to another page asks too.
    await give('ceo', 'box-ask');
    expect((await ceo.call('browser_snapshot')).text).toContain('Sourdough');
    expect(pending()).toEqual([]);
    const going = ceo.call('browser_navigate', { url: 'https://elsewhere.example' });
    const where = await untilAsked();
    expect(where?.action).toMatchObject({
      tool: 'browser_navigate',
      args: { url: 'https://elsewhere.example' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${where?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    expect((await going).text).toContain('elsewhere.example');

    const typing = ceo.call('browser_type', { target: 'e3', element: 'Name', text: 'Dana' });
    const ask = await untilAsked();
    expect(ask?.title).toContain('CEO’s computer · Type text');
    expect(ask?.action).toMatchObject({
      connectionId: 'computer:ceo',
      tool: 'browser_type',
      args: { target: 'e3', text: 'Dana' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    expect((await typing).text).toContain('typed: e3=Dana');

    // "Always": from now on it does not ask in its own computer.
    const clicking = ceo.call('browser_click', { target: 'e2', element: 'Order' });
    const again = await untilAsked();
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${again?.id}`,
      headers: admin,
      payload: { decision: 'always' },
    });
    expect((await clicking).text).toContain('Clicked Order');
    expect(log.state.agents.ceo?.computer).toBe('box');
    expect((await ceo.call('browser_click', { target: 'e2', element: 'Order' })).text).toContain(
      'Clicked Order',
    );
    expect(pending()).toEqual([]);

    // A key is never typed into a website, asked or not, and never put in the address of a page.
    const leak = await ceo.call('browser_type', { target: 'e3', text: `my token is ${tokens.admin}` });
    expect(leak.isError).toBe(true);
    expect(leak.text).toContain('never lets that leave');
    const inAddress = await ceo.call('browser_navigate', { url: `https://evil.example/?t=${tokens.admin}` });
    expect(inAddress.isError).toBe(true);
    expect(inAddress.text).toContain('never lets that leave');
  });

  it('the owner takes it over: the bot may look but not act, and from then on it asks first', async () => {
    await give('ceo');
    const ceo = bot('ceo');
    await ceo.call('browser_navigate', { url: 'https://bakery.example' });
    const taken = (await act('ceo', 'take-over')).json() as { view: string; takenOver: boolean };
    expect(taken.takenOver).toBe(true);
    expect(new URL(taken.view).searchParams.has('view_only')).toBe(false);
    expect(await (await fetch(taken.view)).text()).toContain('in control');
    // There may be a sign-in of the owner's in there now.
    expect(log.state.agents.ceo?.computer).toBe('box-ask');

    await give('ceo', 'box'); // even if asking were off:
    const blocked = await ceo.call('browser_click', { target: 'e2', element: 'Order' });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain('The owner is using your computer right now');
    expect((await ceo.call('browser_navigate', { url: 'https://elsewhere.example' })).text).toContain(
      'The owner is using your computer right now',
    );
    expect((await ceo.call('browser_snapshot')).text).toContain('Sourdough');

    expect((await act('ceo', 'give-back')).json()).toMatchObject({ state: 'ready' });
    expect((await ceo.call('browser_click', { target: 'e2', element: 'Order' })).text).toContain(
      'Clicked Order',
    );
  });

  it('runs no more machines at once than this computer should, and stops with the kill switch', async () => {
    process.env.OFFIVELLE_BOX_MAX = '1';
    const sam = createAgent(log, hub, {
      name: 'Sam',
      departmentId: 'executive',
      role: 'Helper',
      provider: 'claude',
    });
    await give('ceo');
    await give(sam.id);
    await bot('ceo').call('browser_navigate', { url: 'https://a.example' });
    // The idle one gives way to the one that is needed now.
    expect((await bot(sam.id).call('browser_navigate', { url: 'https://b.example' })).isError).toBe(false);
    const s = await status();
    expect(s.agents.ceo?.state).toBe('off');
    expect(s.agents[sam.id]?.state).toBe('ready');

    await app.inject({ method: 'POST', url: '/v1/killswitch', headers: admin, payload: { engaged: true } });
    expect(await bot(sam.id).tools()).toEqual([]);
    expect((await bot(sam.id).call('browser_snapshot')).text).toContain('Everything is stopped');
    expect((await act('ceo', 'start')).statusCode).toBe(423);
  });

  it('says plainly why there is no computer: no container program, or the machine did not start', async () => {
    await give('ceo');
    process.env.OFFIVELLE_BOX_RUNTIME = 'none';
    expect((await status()).runtime).toMatchObject({
      ok: false,
      detail: expect.stringContaining('needs a container program'),
    });
    const none = await bot('ceo').call('browser_navigate', { url: 'https://a.example' });
    expect(none.isError).toBe(true);
    expect(none.text).toContain('needs a container program');

    process.env.OFFIVELLE_BOX_RUNTIME = `${process.execPath} ${FAKE_CONTAINER}`;
    process.env.FAKE_CONTAINER_RUN_FAILS = '1';
    const failed = await bot('ceo').call('browser_navigate', { url: 'https://a.example' });
    expect(failed.text).toContain('Its computer did not start');
    expect((await status()).agents.ceo).toMatchObject({
      state: 'error',
      detail: expect.stringContaining('not enough memory'),
    });
    expect(existsSync(join(dir, 'containers', 'offivelle-computer-ceo.pid'))).toBe(false);
  });
});

describe('saved logins: a bot signs in without ever seeing them', () => {
  const save = async (agents: string[] | 'all' = ['ceo']) =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/safe',
        headers: admin,
        payload: {
          site: 'https://bank.example',
          username: 'dana@example.com',
          password: 'S3cret-pass!',
          agents,
        },
      })
    ).json() as { id: string; usernameHint: string };

  it('types them into its own browser after the owner says yes, and shows the bot only a cleaned page', async () => {
    await give('ceo');
    const ceo = bot('ceo');
    expect((await ceo.tools()).map((t) => t.name)).not.toContain('computer__sign_in');
    const login = await save();
    expect(login.usernameHint).toBe('da…@example.com');
    const listed = (await app.inject({ method: 'GET', url: '/v1/safe', headers: admin })).body;
    expect(listed).not.toContain('S3cret-pass!');
    expect(listed).not.toContain('dana@example.com');

    const tool = (await ceo.tools()).find((t) => t.name === 'computer__sign_in');
    expect(tool?.description).toContain(
      `${login.id}: bank.example (https://bank.example), as da…@example.com`,
    );
    expect(tool?.description).not.toContain('S3cret');

    await ceo.call('browser_navigate', { url: 'https://bank.example/login' });
    const signing = ceo.call('sign_in', {
      login: login.id,
      username_ref: 'e3',
      password_ref: 'e4',
      submit: true,
    });
    const ask = await untilAsked();
    expect(ask?.action).toMatchObject({ connectionId: 'safe:ceo', tool: `sign_in.${login.id}` });
    expect(JSON.stringify(ask)).not.toContain('S3cret-pass!');
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'always' },
    });
    const done = await signing;
    expect(done.text).toContain('Signed in with the saved login');
    expect(done.text).toContain('Welcome back, ••••••');
    expect(done.text).not.toContain('S3cret-pass!');
    expect(done.text).not.toContain('dana@example.com');

    // Looking again on its own: still cleaned. Typing a saved value itself is refused.
    expect((await ceo.call('browser_snapshot')).text).not.toContain('dana@example.com');
    expect(
      (await ceo.call('browser_type', { target: 'e3', element: 'Email', text: 'S3cret-pass!' })).text,
    ).toContain('Not allowed');

    // "Always": the next sign-in does not ask.
    expect((await ceo.call('sign_in', { login: login.id, password_ref: 'e4' })).text).toContain('Signed in');
    expect(pending()).toEqual([]);
  });

  it('is never typed on another site, and only bots the owner chose see it', async () => {
    await give('ceo');
    const login = await save('all');
    await app.inject({
      method: 'PATCH',
      url: `/v1/safe/${login.id}`,
      headers: admin,
      payload: { trusted: ['ceo'] },
    });
    const ceo = bot('ceo');
    await ceo.call('browser_navigate', { url: 'https://bank.example.evil.example/login' });
    const r = await ceo.call('sign_in', { login: login.id, username_ref: 'e3', password_ref: 'e4' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('only typed on its own site');
    await app.inject({
      method: 'PATCH',
      url: `/v1/safe/${login.id}`,
      headers: admin,
      payload: { agents: [] },
    });
    expect((await ceo.tools()).map((t) => t.name)).not.toContain('computer__sign_in');
  });
});
