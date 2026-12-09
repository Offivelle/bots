import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstalledItem, InstallPlan } from '@offivelle/protocol';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

/** The owner's settings for Library items: from the "before you install" sheet, and changed later. */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-libset-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  delete process.env.OFFIVELLE_RESOURCES;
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
  rmSync(dir, { recursive: true, force: true });
});

const ID = 'offivelle.office-decor';
const installed = () => log.state.installed[ID];

async function installPack(settings: object): Promise<InstalledItem> {
  const plan = (
    await app.inject({
      method: 'POST',
      url: '/v1/library/inspect',
      headers: admin,
      payload: { catalogId: ID },
    })
  ).json() as InstallPlan;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/library/install',
    headers: admin,
    payload: { planId: plan.planId, settings },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as InstalledItem;
}

const patch = (body: object) =>
  app.inject({ method: 'PATCH', url: `/v1/library/${ID}/settings`, headers: admin, payload: body });

describe('Library settings', () => {
  it('an agent asks, the owner approves with their own settings from the sheet', async () => {
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'set1' });
    await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'request_install', arguments: { id: ID, reason: 'Plants for the lobby' } },
      },
    });
    const ask = Object.values(log.state.approvals).find((a) => a.kind === 'install');
    expect(ask?.install?.planId).toBeTruthy();
    // The sheet reads the same checked plan.
    const plan = await app.inject({
      method: 'GET',
      url: `/v1/library/plans/${ask?.install?.planId}`,
      headers: admin,
    });
    expect((plan.json() as InstallPlan).manifest.id).toBe(ID);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: {
        decision: 'approve',
        install: { settings: { agents: ['ceo'], departments: [], brains: ['claude'], network: true } },
      },
    });
    expect(res.statusCode).toBe(200);
    for (let i = 0; i < 100 && installed()?.status !== 'ready'; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(installed()?.status).toBe('ready');
    expect(installed()?.settings).toMatchObject({
      agents: ['ceo'],
      departments: [],
      brains: ['claude'],
      network: true,
    });
    expect(log.state.approvals[ask?.id ?? '']?.outcome).toBe('installed');
  });

  it('installing keeps what the owner sent, and nothing they did not', async () => {
    const item = await installPack({ agents: [], network: true });
    expect(item.settings).toMatchObject({ agents: [], network: true });
    expect(item.settings.brains).toBeUndefined();
  });

  it('changing settings keeps what was not sent; null gives a list back to everyone', async () => {
    await installPack({ agents: ['ceo'], departments: ['engineering'], brains: ['claude'], network: true });
    // Only the brains change: the internet stays on, the people stay chosen.
    expect((await patch({ brains: ['claude', 'codex'] })).statusCode).toBe(200);
    expect(installed()?.settings).toMatchObject({
      agents: ['ceo'],
      departments: ['engineering'],
      brains: ['claude', 'codex'],
      network: true,
    });
    // Everyone again, every brain again.
    expect((await patch({ agents: null, departments: null, brains: null })).statusCode).toBe(200);
    const s = installed()?.settings;
    expect(s?.agents).toBeUndefined();
    expect(s?.departments).toBeUndefined();
    expect(s?.brains).toBeUndefined();
    expect(s?.network).toBe(true);
    expect((await patch({ network: false, access: { delete: 'off' } })).statusCode).toBe(200);
    expect(installed()?.settings).toMatchObject({ network: false, access: { delete: 'off' } });
    expect((await patch({ brains: ['robot'] })).statusCode).toBe(400);
  });
});
