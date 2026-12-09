import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from './company.ts';
import { actionWords, onlyReads, refineCall } from './connectors/composio.ts';
import type { DriverTool } from './connectors/driver.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

/** Composio: one key, an app grid, and the same checks on every call as for any other app. */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const FAKE_COMPOSIO = join(import.meta.dirname, '..', 'test', 'fake-composio.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };
const KEY = 'ak_test_composio_key_0123456789';

describe('telling a read from a change by an action’s name', () => {
  it('knows which actions only look', () => {
    for (const slug of [
      'GMAIL_FETCH_EMAILS',
      'GITHUB_LIST_REPOSITORY_ISSUES',
      'NOTION_SEARCH_NOTION_PAGE',
      'GOOGLECALENDAR_FIND_EVENT',
      'SLACK_GET_CHANNEL_HISTORY',
    ])
      expect(onlyReads(slug), slug).toBe(true);
    for (const slug of [
      'GMAIL_SEND_EMAIL',
      'GMAIL_CREATE_EMAIL_DRAFT',
      'SLACK_SENDS_A_MESSAGE_TO_A_SLACK_CHANNEL',
      'GITHUB_CREATE_AN_ISSUE',
      'NOTION_UPDATE_PAGE',
      'STRIPE_REFUND_CHARGE',
      'GMAIL_GET_AND_DELETE_MESSAGE',
      'SOMEAPP_DO_THINGS',
      'GMAIL',
    ])
      expect(onlyReads(slug), slug).toBe(false);
    expect(actionWords('GMAIL_SEND_EMAIL')).toBe('Gmail: send email');
    expect(actionWords('GITHUB_LIST_REPOSITORY_ISSUES')).toBe('Github: list repository issues');
  });

  it('makes "do actions" a read only when every action in it reads, and names what it would do', () => {
    const tool: DriverTool = {
      name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
      description: '',
      inputSchema: {},
      readOnly: false,
      destructive: true,
    };
    const run = (...slugs: string[]) =>
      refineCall(tool, { tools: slugs.map((tool_slug) => ({ tool_slug, arguments: {} })) });
    expect(run('GMAIL_FETCH_EMAILS', 'NOTION_SEARCH_NOTION_PAGE')).toMatchObject({
      readOnly: true,
      destructive: false,
    });
    expect(run('GMAIL_FETCH_EMAILS', 'GMAIL_SEND_EMAIL')).toMatchObject({
      readOnly: false,
      destructive: false,
      title: 'Gmail: fetch emails; Gmail: send email',
    });
    expect(run('GMAIL_DELETE_MESSAGE')).toMatchObject({ readOnly: false, destructive: true });
    expect(run('A_GET_X', 'A_GET_Y', 'A_GET_Z', 'A_LIST_W', 'A_SEND_V').title).toBe(
      'A: get x; A: get y; A: get z; A: list w and 1 more',
    );
    // Nothing named, or not a list: never taken for a read.
    expect(refineCall(tool, {}).readOnly).toBe(false);
    expect(refineCall(tool, { tools: 'GMAIL_FETCH_EMAILS' }).readOnly).toBe(false);
    // Other tools are left as they are.
    const search: DriverTool = {
      name: 'COMPOSIO_SEARCH_TOOLS',
      description: '',
      inputSchema: {},
      readOnly: true,
    };
    expect(refineCall(search, { tools: [] })).toBe(search);
  });
});

describe('Composio in the app', () => {
  let dir: string;
  let log: EventLog;
  let hub: Hub;
  let app: FastifyInstance;
  let runner: AgentRunner;
  let child: ChildProcess;
  let calls: string;
  const port = 49_000 + Math.floor(Math.random() * 2000);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'offivelle-composio-'));
    process.env.OFFIVELLE_HOME = dir;
    process.env.CODEX_HOME = join(dir, 'codex-home');
    process.env.OFFIVELLE_ACTION_WAIT_MS = '400';
    process.env.OFFIVELLE_COMPOSIO_URL = `http://127.0.0.1:${port}`;
    calls = join(dir, 'composio-calls.jsonl');
    child = spawn(process.execPath, [FAKE_COMPOSIO, '--port', String(port), '--key', KEY], {
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, FAKE_COMPOSIO_LOG: calls },
    });
    await new Promise<void>((resolve) => child.stdout?.once('data', () => resolve()));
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
    child.kill();
    rmSync(dir, { recursive: true, force: true });
    delete process.env.OFFIVELLE_ACTION_WAIT_MS;
    delete process.env.OFFIVELLE_COMPOSIO_URL;
  });

  const connect = (apiKey: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/connectors',
      headers: admin,
      payload: { kind: 'composio', apiKey },
    });
  const made = () =>
    existsSync(calls)
      ? readFileSync(calls, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { name: string })
      : [];
  const rpc = (token: string, method: string, params: object) =>
    app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method, params },
    });

  it('refuses a wrong key in plain words and keeps nothing; a right key connects, and the key is nowhere in the world', async () => {
    const bad = await connect('ak_wrong_key_000000000000');
    expect(bad.statusCode).toBe(400);
    expect((bad.json() as { error: string }).error).toContain('Composio did not accept this key');
    expect(Object.values(log.state.connections).filter((c) => c.kind === 'composio')).toEqual([]);

    const ok = await connect(KEY);
    expect(ok.statusCode, ok.body).toBe(201);
    const c = (
      ok.json() as {
        connection: { id: string; status: string; tools: Array<{ name: string; readOnly: boolean }> };
      }
    ).connection;
    expect(c.status).toBe('connected');
    // Agents get "find", "read the details" and "do"; never the remote computer or managing sign-ins.
    expect(c.tools.map((t) => [t.name, t.readOnly])).toEqual([
      ['COMPOSIO_SEARCH_TOOLS', true],
      ['COMPOSIO_GET_TOOL_SCHEMAS', true],
      ['COMPOSIO_MULTI_EXECUTE_TOOL', false],
    ]);
    expect(JSON.stringify(log.state)).not.toContain(KEY);
    // One Composio at a time.
    expect((await connect(KEY)).statusCode).toBe(409);
  });

  it('takes the key a free Composio account shows (ck_, Composio Connect): one MCP address, its own header', async () => {
    process.env.OFFIVELLE_COMPOSIO_CONNECT_URL = `http://127.0.0.1:${port}/connect/mcp`;
    try {
      const bad = await connect('ck_wrong_key_0000000000');
      expect(bad.statusCode).toBe(400);
      expect((bad.json() as { error: string }).error).toContain('Settings → Sessions & API Key');
      const ok = await connect('ck_test_consumer_key_123456');
      expect(ok.statusCode, ok.body).toBe(201);
      const c = (ok.json() as { connection: { id: string; status: string; tools: Array<{ name: string }> } })
        .connection;
      expect(c.status).toBe('connected');
      expect(c.tools.map((t) => t.name)).toEqual([
        'COMPOSIO_SEARCH_TOOLS',
        'COMPOSIO_GET_TOOL_SCHEMAS',
        'COMPOSIO_MULTI_EXECUTE_TOOL',
      ]);
      // No developer session was made; the apps are chosen in the owner's Composio account.
      expect(made().some((m) => m.name === 'tool_router/session')).toBe(false);
      const apps = await app.inject({ method: 'GET', url: '/v1/composio/apps', headers: admin });
      expect(apps.json()).toEqual({ apps: [], connect: true });
      expect(JSON.stringify(log.state)).not.toContain('ck_test_consumer_key_123456');
    } finally {
      delete process.env.OFFIVELLE_COMPOSIO_CONNECT_URL;
    }
  });

  it('lists the apps, gives the page to sign in to one, shows it as connected, and takes it away again', async () => {
    const apps = (query = '') =>
      app.inject({ method: 'GET', url: `/v1/composio/apps${query}`, headers: admin });
    expect((await apps()).statusCode).toBe(409); // not connected yet
    await connect(KEY);
    expect((await app.inject({ method: 'GET', url: '/v1/composio/apps', headers: host })).statusCode).toBe(
      401,
    );

    const list = (await apps()).json() as {
      apps: Array<{
        slug: string;
        name: string;
        noSignIn: boolean;
        logo?: string;
        categories: string[];
        account?: unknown;
      }>;
    };
    expect(list.apps.map((a) => a.slug)).toEqual(['gmail', 'notion', 'hackernews']); // the retired one is left out
    expect(list.apps[0]).toEqual({
      slug: 'gmail',
      name: 'Gmail',
      about: 'Read and send email.',
      logo: 'https://logos.example/gmail.svg',
      categories: ['Email'],
      noSignIn: false,
    });
    expect(list.apps[2]?.noSignIn).toBe(true);
    expect(((await apps('?search=not')).json() as { apps: unknown[] }).apps).toHaveLength(1);

    const link = await app.inject({ method: 'POST', url: '/v1/composio/apps/gmail/connect', headers: admin });
    expect(link.statusCode, link.body).toBe(200);
    const { url } = link.json() as { url: string };
    expect(url).toContain('/link/');
    // Started, not finished: shown as not working yet.
    const waiting = ((await apps()).json() as typeof list).apps[0]?.account as {
      id: string;
      working: boolean;
    };
    expect(waiting.working).toBe(false);
    await fetch(url); // the owner finishes on Composio's page
    const done = ((await apps()).json() as typeof list).apps[0]?.account as { id: string; working: boolean };
    expect(done).toEqual({ id: waiting.id, working: true });

    expect(
      (await app.inject({ method: 'POST', url: '/v1/composio/apps/nope/connect', headers: admin }))
        .statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: '/v1/composio/apps/..%2Fx/connect', headers: admin }))
        .statusCode,
    ).toBe(400);
    const gone = await app.inject({
      method: 'DELETE',
      url: `/v1/composio/accounts/${done.id}`,
      headers: admin,
    });
    expect(gone.statusCode).toBe(204);
    expect(((await apps()).json() as typeof list).apps[0]?.account).toBeUndefined();
  });

  it('lets an agent read by itself, asks the owner before anything is sent or changed, and never offers the hidden tools', async () => {
    const id = ((await connect(KEY)).json() as { connection: { id: string } }).connection.id;
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'composio-run' });
    const names = (
      (await rpc(token, 'tools/list', {})).json() as { result: { tools: Array<{ name: string }> } }
    ).result.tools
      .map((t) => t.name)
      .filter((n) => n.startsWith(`${id}__`));
    expect(names).toEqual([
      `${id}__COMPOSIO_SEARCH_TOOLS`,
      `${id}__COMPOSIO_GET_TOOL_SCHEMAS`,
      `${id}__COMPOSIO_MULTI_EXECUTE_TOOL`,
    ]);
    const call = async (name: string, args: object) =>
      (await rpc(token, 'tools/call', { name: `${id}__${name}`, arguments: args })).json() as {
        result?: { content: Array<{ text: string }>; isError?: boolean };
        error?: { message: string };
      };

    // Only reading: runs at once.
    const read = await call('COMPOSIO_MULTI_EXECUTE_TOOL', {
      tools: [{ tool_slug: 'GMAIL_FETCH_EMAILS', arguments: { max_results: 3 } }],
    });
    expect(read.result?.content[0]?.text).toContain('GMAIL_FETCH_EMAILS');
    expect(made().map((c) => c.name)).toEqual(['COMPOSIO_MULTI_EXECUTE_TOOL']);

    // Sending: nothing leaves until the owner says yes, and the request names the action.
    const send = await call('COMPOSIO_MULTI_EXECUTE_TOOL', {
      tools: [{ tool_slug: 'GMAIL_SEND_EMAIL', arguments: { to: 'sara@example.com', body: 'Hello' } }],
    });
    expect(made()).toHaveLength(1);
    const pending = Object.values(log.state.approvals).filter((a) => a.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.title).toContain('Gmail: send email');
    expect(JSON.stringify(send)).not.toContain('"did":"GMAIL_SEND_EMAIL"');

    // The hidden tools are not there to call, whatever name is tried.
    for (const hidden of ['COMPOSIO_REMOTE_BASH_TOOL', 'COMPOSIO_MANAGE_CONNECTIONS']) {
      const tried = await call(hidden, { command: 'ls', toolkits: ['gmail'] });
      expect(JSON.stringify(tried)).toMatch(/isn't one of your tools|not available/);
    }
    expect(made()).toHaveLength(1);
  });
});
