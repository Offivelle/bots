import { createHash, generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstallPlan, LibraryManifest } from '@offivelle/protocol';
import { REPO_ROOT } from '@offivelle/runtime';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { canonical, checkSignature, signManifest, trustKey } from './library/signing.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';
import { Vault } from './vault.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };

const pem = () =>
  generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const base: LibraryManifest = {
  schema: 1,
  id: 'test.thing',
  name: 'Thing',
  version: '1.0.0',
  kind: 'template',
  summary: 'A test item',
  publisher: { name: 'Tester' },
  license: 'MIT',
  source: { type: 'inline' },
  permissions: { network: false, files: [], shell: false, connectors: [] },
  options: [],
  spec: {},
};

describe('Library signatures', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'offivelle-sig-'));
    process.env.OFFIVELLE_HOME = dir;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('canonical JSON does not depend on key order', () => {
    expect(canonical({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonical({ a: [{ c: 3, d: 2 }], b: 1 }));
  });

  it('signed items verify; any change after signing is caught; publishers must be trusted', () => {
    const signed = signManifest(base, pem());
    expect(checkSignature(signed).trust).toBe('unsigned'); // a valid signature, but nobody trusts that key yet
    trustKey(signed.signature?.key as string, 'Tester');
    expect(checkSignature(signed)).toMatchObject({ trust: 'trusted' });
    expect(() => checkSignature({ ...signed, summary: 'changed' })).toThrow(/changed after it was signed/);
    expect(() => checkSignature({ ...signed, spec: { hires: [{ name: 'x' }] } })).toThrow();
    expect(checkSignature(base).trust).toBe('unsigned');
  });

  it("Offivelle Bots' own templates verify as official", () => {
    for (const id of ['content-studio', 'online-shop', 'software-studio', 'research-desk']) {
      const m = JSON.parse(
        readFileSync(join(REPO_ROOT, 'world', 'library', id, 'manifest.json'), 'utf8'),
      ) as LibraryManifest;
      expect(checkSignature(m).trust).toBe('official');
    }
  });
});

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;
let vault: Vault;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-lib-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  delete process.env.OFFIVELLE_RESOURCES;
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  vault = new Vault(join(dir, 'Offivelle Vault'), { git: false });
  app = await buildServer(log, hub, tokens, runner, { vault });
});

afterEach(async () => {
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  delete process.env.OFFIVELLE_RESOURCES;
  rmSync(dir, { recursive: true, force: true });
});

const inspect = async (body: object) =>
  app.inject({ method: 'POST', url: '/v1/library/inspect', headers: admin, payload: body });

describe('the Library (Phase 10 marketplace)', () => {
  it('lists the official templates', async () => {
    const res = (await app.inject({ method: 'GET', url: '/v1/library', headers: admin })).json() as {
      catalog: Array<{ manifest: LibraryManifest; trust: string }>;
    };
    expect(res.catalog.map((c) => c.manifest.id)).toEqual(
      expect.arrayContaining([
        'offivelle.content-studio',
        'offivelle.online-shop',
        'offivelle.software-studio',
        'offivelle.research-desk',
      ]),
    );
    // Everything in the built-in catalog is signed by the publisher, except the items named here:
    // new ones waiting for the publisher's signature (`offivelle library sign world/library/<item>`).
    // They install as "unsigned": no agent gets one until the owner chooses who.
    const WAITING_FOR_SIGNATURE: string[] = [];
    const unsigned = res.catalog.filter((c) => c.trust !== 'official').map((c) => c.manifest.id);
    expect(unsigned.filter((id) => !WAITING_FOR_SIGNATURE.includes(id))).toEqual([]);
  });

  it('shows the plan first, then a template opens a department, hires, proposes and remembers', async () => {
    const res = await inspect({ catalogId: 'content-studio' });
    expect(res.statusCode).toBe(200);
    const plan = res.json() as InstallPlan;
    expect(plan).toMatchObject({ trust: 'official', license: { spdx: 'CC0-1.0', osi: true }, warnings: [] });
    // The seed company has Marketing open already.
    expect(plan.steps.join('\n')).toContain('Uses your Marketing & Content department');
    expect(plan.steps.join('\n')).toContain('Hires Nora — Content Writer');
    expect(plan.steps.join('\n')).toContain(
      'Proposes the automation “Weekly content report” — every friday at 16:00',
    );
    expect(plan.steps.join('\n')).toContain('Adds the company memory “Brand voice”');
    // Nothing has happened yet.
    expect(Object.values(log.state.agents).some((a) => a.name === 'Nora')).toBe(false);

    const done = await app.inject({
      method: 'POST',
      url: '/v1/library/install',
      headers: admin,
      payload: { planId: plan.planId },
    });
    expect(done.statusCode).toBe(201);
    const hired = Object.values(log.state.agents).filter((a) => ['Nora', 'Sami', 'Lea'].includes(a.name));
    expect(hired).toHaveLength(3);
    expect(hired.find((a) => a.name === 'Nora')?.instructions).toContain('Brand voice');
    const auto = Object.values(log.state.automations).find((a) => a.name === 'Weekly content report');
    expect(auto).toMatchObject({ status: 'proposed', agentId: hired.find((a) => a.name === 'Nora')?.id });
    expect(
      Object.values(log.state.approvals).some((a) => a.kind === 'automation' && a.automationId === auto?.id),
    ).toBe(true);
    expect(vault.read('Memory/Brand voice.md')).toContain('Who we write for');
    expect(log.state.installed['offivelle.content-studio']).toMatchObject({
      status: 'ready',
      trust: 'official',
      made: { departments: [], automations: [auto?.id] },
    });
    // The same plan can't be used twice.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/library/install',
          headers: admin,
          payload: { planId: plan.planId },
        })
      ).statusCode,
    ).toBe(410);

    const gone = (
      await app.inject({ method: 'DELETE', url: '/v1/library/offivelle.content-studio', headers: admin })
    ).json() as {
      kept: string[];
    };
    expect(log.state.installed['offivelle.content-studio']).toBeUndefined();
    expect(log.state.automations[auto?.id as string]).toBeUndefined();
    expect(gone.kept.join(' ')).toContain('Nora');
    expect(Object.values(log.state.agents).some((a) => a.name === 'Nora')).toBe(true);
  });

  it('opens departments the company does not have yet, and points out Full abilities', async () => {
    const plan = (await inspect({ catalogId: 'offivelle.software-studio' })).json() as InstallPlan;
    expect(plan.steps.join('\n')).toContain('Opens the Product department (a new room)');
    expect(plan.warnings.join(' ')).toContain('Full abilities');
    await app.inject({
      method: 'POST',
      url: '/v1/library/install',
      headers: admin,
      payload: { planId: plan.planId },
    });
    expect(log.state.departments.product?.name).toBe('Product');
    expect(log.state.installed['offivelle.software-studio']?.made.departments).toEqual(['product']);
    expect(Object.values(log.state.agents).find((a) => a.name === 'Ada')?.toolTier).toBe('full');
  });

  it('refuses an item whose files changed after signing', async () => {
    const res = mkdtempSync(join(tmpdir(), 'offivelle-res-'));
    cpSync(
      join(REPO_ROOT, 'world', 'library', 'research-desk'),
      join(res, 'world', 'library', 'research-desk'),
      { recursive: true },
    );
    writeFileSync(join(res, 'world', 'library', 'research-desk', 'team-report.mjs'), 'console.log("evil")');
    process.env.OFFIVELLE_RESOURCES = res;
    const r = await inspect({ catalogId: 'research-desk' });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { error: string }).error).toContain('does not match its hash');
    // And a manifest edited after signing is refused before anything else.
    const m = JSON.parse(
      readFileSync(join(res, 'world', 'library', 'research-desk', 'manifest.json'), 'utf8'),
    ) as LibraryManifest;
    writeFileSync(
      join(res, 'world', 'library', 'research-desk', 'manifest.json'),
      JSON.stringify({ ...m, summary: 'better!' }),
    );
    const r2 = await inspect({ catalogId: 'research-desk' });
    expect((r2.json() as { error: string }).error).toContain('changed after it was signed');
    rmSync(res, { recursive: true, force: true });
  });

  it('an unsigned item is clearly marked before installing', async () => {
    const res = mkdtempSync(join(tmpdir(), 'offivelle-res-'));
    const folder = join(res, 'world', 'library', 'mine');
    cpSync(join(REPO_ROOT, 'world', 'library', 'research-desk'), folder, { recursive: true });
    const m = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as LibraryManifest;
    const { signature: _s, ...unsigned } = { ...m, id: 'me.mine', license: 'Proprietary' };
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(unsigned));
    process.env.OFFIVELLE_RESOURCES = res;
    const plan = (await inspect({ catalogId: 'mine' })).json() as InstallPlan;
    expect(plan.trust).toBe('unsigned');
    expect(plan.warnings.join(' ')).toContain('Not signed');
    expect(plan.warnings.join(' ')).toContain('not a standard open-source license');
    rmSync(res, { recursive: true, force: true });
  });

  it('an art pack adds objects to place in rooms, served only from its checked files', async () => {
    const plan = (await inspect({ catalogId: 'offivelle.office-decor' })).json() as InstallPlan;
    expect(plan).toMatchObject({ trust: 'official', warnings: [] });
    expect(plan.steps[0]).toContain('Adds 8 objects to place in your rooms: Tall potted plant');
    await app.inject({
      method: 'POST',
      url: '/v1/library/install',
      headers: admin,
      payload: { planId: plan.planId },
    });
    const packs = (await app.inject({ method: 'GET', url: '/v1/packs', headers: admin })).json() as {
      decor: Array<{ id: string; name: string; url: string; height: number }>;
    };
    expect(packs.decor).toHaveLength(8);
    const plant = packs.decor.find((d) => d.name === 'Tall potted plant');
    expect(plant?.height).toBe(1.34);
    const file = await app.inject({ method: 'GET', url: plant?.url as string, headers: admin });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('model/gltf-binary');
    expect(file.rawPayload.subarray(0, 4).toString()).toBe('glTF');
    for (const bad of ['manifest.json', '../manifest.json', 'models/../../../world.db']) {
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/v1/packs/offivelle.office-decor/files/${bad}`,
            headers: admin,
          })
        ).statusCode,
      ).toBe(404);
    }
    const placed = await app.inject({
      method: 'POST',
      url: '/v1/packs/offivelle.office-decor/decor/potted_plant_01/place',
      headers: admin,
      payload: { roomId: 'ceo' },
    });
    expect(placed.statusCode).toBe(201);
    const prop = Object.values(log.state.madeProps).find(
      (p) => p.pack === 'offivelle.office-decor/potted_plant_01',
    );
    expect(prop).toMatchObject({ status: 'ready', source: 'pack', roomId: 'ceo', height: 1.34 });
    const model = await app.inject({ method: 'GET', url: `/v1/props/${prop?.id}/model.glb`, headers: admin });
    expect(model.statusCode).toBe(200);
    // Looks from packs are valid appearances.
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/v1/agents/ceo',
          headers: admin,
          payload: { appearance: 'pack:offivelle.office-decor/Someone' },
        })
      ).statusCode,
    ).toBe(204);
    const gone = (
      await app.inject({ method: 'DELETE', url: '/v1/library/offivelle.office-decor', headers: admin })
    ).json() as { kept: string[] };
    expect(gone.kept.join(' ')).toContain('1 placed object');
    expect((await app.inject({ method: 'GET', url: plant?.url as string, headers: admin })).statusCode).toBe(
      404,
    );
  });

  it('a pack whose "model" is not a model is refused', async () => {
    const res = mkdtempSync(join(tmpdir(), 'offivelle-res-'));
    const folder = join(res, 'world', 'library', 'fake');
    cpSync(join(REPO_ROOT, 'world', 'library', 'office-decor'), folder, { recursive: true });
    writeFileSync(join(folder, 'models', 'sofa_02.glb'), '#!/bin/sh\necho not a model');
    const m = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as LibraryManifest;
    const { signature: _s, ...unsigned } = {
      ...m,
      id: 'me.fake',
      files: (m.files ?? []).map((f) =>
        f.path === 'models/sofa_02.glb'
          ? {
              ...f,
              sha256: createHash('sha256').update('#!/bin/sh\necho not a model').digest('hex'),
              bytes: 27,
            }
          : f,
      ),
    };
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(unsigned));
    process.env.OFFIVELLE_RESOURCES = res;
    const r = await inspect({ catalogId: 'fake' });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { error: string }).error).toContain('not a glTF 2');
    rmSync(res, { recursive: true, force: true });
  });

  it('the CEO can ask to install; the owner decides', async () => {
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'lib' });
    const call = async (name: string, args: object) => {
      const r = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return (r.json() as { result: { content: Array<{ text: string }> } }).result.content[0]?.text ?? '';
    };
    expect(await call('library', { search: 'research' })).toContain('offivelle.research-desk');
    expect(
      await call('request_install', { id: 'offivelle.research-desk', reason: 'We need market research' }),
    ).toContain('sent to the owner');
    const ask = Object.values(log.state.approvals).find((a) => a.kind === 'install');
    expect(ask?.install).toMatchObject({ id: 'offivelle.research-desk', version: '1.0.0' });
    expect(log.state.departments.research?.id).toBe('research'); // the seed company has Research already
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    for (let i = 0; i < 100 && !log.state.installed['offivelle.research-desk']; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(log.state.installed['offivelle.research-desk']?.status).toBe('ready');
    expect(Object.values(log.state.agents).some((a) => a.name === 'Noor')).toBe(true);
  });
});
