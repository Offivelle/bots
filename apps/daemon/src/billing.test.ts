import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };
const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
const OPENAI = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

async function until(check: () => boolean, ms = 8000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-billing-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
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

const company = (patch: object) =>
  app.inject({ method: 'PATCH', url: '/v1/company', headers: admin, payload: patch });
const addKey = (provider: string, key: string) =>
  app.inject({ method: 'POST', url: '/v1/brains/keys', headers: admin, payload: { provider, key } });
const say = (content: string) =>
  app.inject({ method: 'POST', url: '/v1/agents/ceo/chat', headers: admin, payload: { content } });
const lastReply = () =>
  log
    .chat('ceo')
    .filter((m) => m.from === 'agent')
    .at(-1)?.content ?? '';

describe('brains on an API key (opt-in)', () => {
  it('needs a key and a daily budget before switching, and never shows the key back', async () => {
    expect((await company({ billing: { claude: 'api' } })).statusCode).toBe(400);
    expect((await addKey('anthropic', 'not-a-key')).statusCode).toBe(400);
    expect((await addKey('anthropic', KEY)).statusCode).toBe(200);
    const status = (await app.inject({ method: 'GET', url: '/v1/brains/keys', headers: admin })).json() as {
      keys: { anthropic: { set: boolean; hint: string } };
    };
    expect(status.keys.anthropic).toEqual({ set: true, hint: '…6789' });
    const noBudget = await company({ billing: { claude: 'api' } });
    expect((noBudget.json() as { error: string }).error).toContain('daily budget');
    expect((await company({ billing: { claude: 'api' }, dailyBudgetUsd: 5 })).statusCode).toBe(204);
    expect(log.state.company.billing?.claude).toBe('api');
    // The budget can't be removed while a key pays; the key can't be removed while it's in use.
    expect((await company({ dailyBudgetUsd: 0 })).statusCode).toBe(400);
    expect(
      (await app.inject({ method: 'DELETE', url: '/v1/brains/keys/anthropic', headers: admin })).statusCode,
    ).toBe(409);
    // Nowhere in the world.
    expect(JSON.stringify(log.state)).not.toContain(KEY);
    expect(JSON.stringify(log.recent(500))).not.toContain(KEY);
  });

  it('an API-key run uses the key through the helper; the key file is gone afterwards', async () => {
    await addKey('anthropic', KEY);
    await company({ billing: { claude: 'api' }, dailyBudgetUsd: 5 });
    await say('hello on the key');
    await until(() => lastReply().includes('hello on the key'));
    expect(log.recent(50).some((e) => e.kind === 'alert' && e.text?.startsWith('Stopped'))).toBe(false);
    // The key file goes when the run's process exits, a moment after its last reply.
    await until(() => readdirSync(join(dir, 'runtime')).every((f) => !f.endsWith('.key')));
    // Back on the plan: a run that reports a key is stopped, exactly as before.
    await company({ billing: { claude: 'plan' } });
    await say('apikey please');
    await until(() =>
      log.recent(50).some((e) => e.kind === 'alert' && e.text?.includes('instead of your subscription')),
    );
  });

  it("the daily budget is a hard stop with a key — the owner's messages too", async () => {
    await addKey('anthropic', KEY);
    await company({ billing: { claude: 'api' }, dailyBudgetUsd: 0.0005 });
    await say('first');
    await until(() => lastReply().includes('first'));
    await say('second');
    await until(() => lastReply().includes('budget'));
    expect(lastReply()).toContain('used up');
  });

  it('Codex on a key gets it only through its own variable, with its own provider', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/v1/agents/ceo',
      headers: admin,
      payload: { provider: 'codex' },
    });
    expect((await addKey('openai', OPENAI)).statusCode).toBe(200);
    await company({ billing: { codex: 'api' }, dailyBudgetUsd: 5 });
    await say('hi codex');
    await until(() => lastReply().includes('hi codex'));
    expect(lastReply()).toContain('provider=myworld-openai');
    expect(lastReply()).toContain('apikey-env');
    expect(existsSync(join(dir, 'runtime', 'connectors', 'brain_keys.json'))).toBe(true);
  });
});
