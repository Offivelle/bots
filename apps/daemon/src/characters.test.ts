import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { figure } from '../test/figure.ts';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const headers = { host: '127.0.0.1:7430', authorization: `Bearer ${tokens.admin}` };
let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mw-own-models-'));
  process.env.OFFIVELLE_HOME = dir;
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, []);
  app = await buildServer(log, hub, tokens, runner);
});
afterEach(async () => {
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
});
const upload = async (url: string, body: Uint8Array | string) =>
  app.inject({
    method: 'POST',
    url,
    headers: { ...headers, 'content-type': 'model/gltf-binary' },
    payload: Buffer.from(body),
  });

describe('the owner’s own 3D files', () => {
  it('a figure becomes a character an agent can wear, and can be removed', async () => {
    const added = await upload('/v1/characters?name=Santa&height=1.8', await figure());
    expect(added.statusCode).toBe(201);
    const c = added.json() as { id: string; name: string; height: number; notes: string[] };
    expect(c).toMatchObject({ name: 'Santa', height: 1.8, notes: ['legs: measured', 'arms: measured'] });
    expect(
      (
        (await app.inject({ method: 'GET', url: '/v1/characters', headers })).json() as {
          characters: unknown[];
        }
      ).characters,
    ).toHaveLength(1);
    const file = await app.inject({ method: 'GET', url: `/v1/characters/${c.id}/model.glb`, headers });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.subarray(0, 4).toString('latin1')).toBe('glTF');
    // The CEO wears it; an unknown one is refused.
    const wear = (appearance: string) =>
      app.inject({ method: 'PATCH', url: '/v1/agents/ceo', headers, payload: { appearance } });
    expect((await wear(`char:${c.id}`)).statusCode).toBe(204);
    expect(log.state.agents.ceo?.appearance).toBe(`char:${c.id}`);
    expect((await wear('char:c-00000000')).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/v1/characters/${c.id}`, headers })).statusCode).toBe(
      204,
    );
    expect(
      (await app.inject({ method: 'GET', url: `/v1/characters/${c.id}/model.glb`, headers })).statusCode,
    ).toBe(404);
  });

  it('places an object in a room, made light first; refuses what is not a .glb', async () => {
    const placed = await upload('/v1/props/upload?name=Statue&roomId=lobby&height=1.5', await figure());
    expect(placed.statusCode).toBe(201);
    const prop = placed.json() as { id: string; source: string; status: string; roomId: string };
    expect(prop).toMatchObject({ source: 'file', status: 'ready', roomId: 'lobby' });
    expect(log.state.madeProps[prop.id]?.name).toBe('Statue');
    expect((await upload('/v1/props/upload?name=X&roomId=lobby', 'not a model')).statusCode).toBe(400);
    expect((await upload('/v1/characters?name=X', 'not a model')).statusCode).toBe(400);
    // Nobody but the company may add files.
    const anon = await app.inject({
      method: 'POST',
      url: '/v1/characters?name=X',
      headers: { host: headers.host, 'content-type': 'model/gltf-binary' },
      payload: Buffer.from(await figure()),
    });
    expect(anon.statusCode).toBe(401);
  });
});
