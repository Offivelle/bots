import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from '../company.ts';
import { EventLog } from '../event-log.ts';
import { Hub } from '../hub.ts';
import { ownBriefPath } from '../persona.ts';
import { Vault } from '../vault.ts';
import { importRoutes } from './routes.ts';
import { zip } from './zip-for-tests.ts';

/** "Bring your Muse / OpenClaw" through its routes: find, preview, bring over what was ticked. */

const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const admin = { host: '127.0.0.1:7430', authorization: `Bearer ${tokens.admin}` };

let dir: string;
let log: EventLog;
let hub: Hub;
let vault: Vault;
let app: FastifyInstance;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-import-'));
  process.env.OFFIVELLE_HOME = join(dir, 'home');
  const claw = join(dir, 'openclaw', 'workspace');
  mkdirSync(join(claw, 'memory'), { recursive: true });
  writeFileSync(join(claw, 'SOUL.md'), '# Soul\n\nCheerful and brief. Loves a pun.');
  writeFileSync(join(claw, 'IDENTITY.md'), '- **Name:** Jolly');
  writeFileSync(join(claw, 'USER.md'), 'Dana runs a bakery in Porto.');
  writeFileSync(
    join(claw, 'MEMORY.md'),
    '## Suppliers\nFlour on Tuesdays.\n\n## Prices\nSourdough is €4.50.',
  );
  writeFileSync(join(claw, 'memory', '2026-09-14.md'), 'Oven repaired.');
  writeFileSync(join(claw, 'TOOLS.md'), 'I use Gmail, Notion and Telegram.');
  // Outside the workspace, through a link: never followed.
  writeFileSync(join(dir, 'private.md'), 'secret diary');
  symlinkSync(join(dir, 'private.md'), join(claw, 'memory', 'linked.md'));
  process.env.OFFIVELLE_IMPORT_OPENCLAW = claw;
  process.env.OFFIVELLE_IMPORT_HERMES = join(dir, 'no-hermes');
  process.env.OFFIVELLE_IMPORT_CLAUDE = join(dir, 'no-claude');

  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  vault = new Vault(join(dir, 'Offivelle Vault'), { git: false });
  vault.ensure('Test Co');
  app = Fastify();
  importRoutes(app, { tokens, log, hub, vault });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  hub.close();
  log.close();
  delete process.env.OFFIVELLE_IMPORT_OPENCLAW;
  delete process.env.OFFIVELLE_IMPORT_HERMES;
  delete process.env.OFFIVELLE_IMPORT_CLAUDE;
  rmSync(dir, { recursive: true, force: true });
});

type Preview = {
  previewId: string;
  source: string;
  name?: string;
  apps: Array<{ id: string; name: string }>;
  pieces: Array<{ id: string; kind: string; title: string; text: string; pick: boolean }>;
  skipped: Array<{ path: string; why: string }>;
};

const inspectLocal = async () =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/import/inspect',
      headers: admin,
      payload: { local: 'openclaw' },
    })
  ).json() as Preview;

describe('bring your Muse / OpenClaw', () => {
  it('finds OpenClaw on this Mac, and only that', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/import/found', headers: admin });
    expect(res.json()).toEqual({
      // Shown with ~ for the home folder (the test folder may be inside it, as on GitHub's machines).
      found: [
        {
          source: 'openclaw',
          name: 'OpenClaw',
          path: process.env.OFFIVELLE_IMPORT_OPENCLAW?.replace(homedir(), '~'),
        },
      ],
    });
    expect((await app.inject({ method: 'GET', url: '/v1/import/found' })).statusCode).toBe(401);
  });

  it('previews without saving, suggests the apps it used, never follows links', async () => {
    const p = await inspectLocal();
    expect(p.source).toBe('openclaw');
    expect(p.name).toBe('Jolly');
    expect(p.apps.map((a) => a.id).sort()).toEqual(['email', 'notion', 'telegram']);
    expect(p.pieces.map((x) => x.title)).not.toContain('linked');
    expect(JSON.stringify(p)).not.toContain('secret diary');
    expect(log.state.agents.ceo?.instructions ?? '').not.toContain('Cheerful');
  });

  it('brings over only what was ticked: personality, name, about you, memories', async () => {
    const p = await inspectLocal();
    const pick = p.pieces.filter((x) => x.kind !== 'daily' && x.pick).map((x) => x.id);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/import/apply',
      headers: admin,
      payload: { previewId: p.previewId, picks: pick, useName: true },
    });
    expect(res.statusCode).toBe(200);
    const out = res.json() as { personality: boolean; name: string; brief: boolean; notes: string[] };
    expect(out).toMatchObject({ personality: true, name: 'Jolly', brief: true });
    expect(out.notes.sort()).toEqual(['Memory/From OpenClaw/Prices.md', 'Memory/From OpenClaw/Suppliers.md']);

    const ceo = log.state.agents.ceo;
    expect(ceo?.name).toBe('Jolly');
    expect(ceo?.instructions).toContain('Cheerful and brief');
    expect(readFileSync(ownBriefPath(), 'utf8')).toContain('Dana runs a bakery in Porto.');
    expect(readFileSync(join(dir, 'Offivelle Vault', 'Memory/From OpenClaw/Prices.md'), 'utf8')).toContain(
      'Sourdough is €4.50.',
    );
    // The preview is used up.
    const again = await app.inject({
      method: 'POST',
      url: '/v1/import/apply',
      headers: admin,
      payload: { previewId: p.previewId, picks: pick },
    });
    expect(again.statusCode).toBe(410);
  });

  it('bringing the same export again replaces the personality instead of adding it twice', async () => {
    for (let i = 0; i < 2; i++) {
      const p = await inspectLocal();
      const soul = p.pieces.filter((x) => x.kind === 'personality').map((x) => x.id);
      await app.inject({
        method: 'POST',
        url: '/v1/import/apply',
        headers: admin,
        payload: { previewId: p.previewId, picks: soul },
      });
    }
    expect(log.state.agents.ceo?.instructions?.match(/Cheerful and brief/g)).toHaveLength(1);
  });

  it('reads a .zip export sent as the body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/import/inspect',
      headers: { ...admin, 'content-type': 'application/zip' },
      payload: zip({ 'export/SOUL.md': 'Calm.', 'export/.env': 'KEY=1' }),
    });
    expect(res.statusCode).toBe(200);
    const p = res.json() as Preview;
    expect(p.pieces.map((x) => x.kind)).toEqual(['personality']);
    expect(p.skipped).toEqual([{ path: 'export/.env', why: 'may hold keys or passwords — not opened' }]);
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/import/inspect',
      headers: { ...admin, 'content-type': 'application/zip' },
      payload: Buffer.from('not a zip'),
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('an export on this Mac, read in place', () => {
  it('reads a .zip or a folder by its path, and refuses Offivelle Bots’ own folder', async () => {
    const file = join(dir, 'muse-export.zip');
    writeFileSync(
      file,
      zip({
        'home/hatch/SOUL.md': 'Upbeat.',
        'home/hatch/.ssh/id_ed25519': 'KEY',
        'opt/hatch/x.md': 'system',
      }),
    );
    const inspect = (path: string) =>
      app.inject({ method: 'POST', url: '/v1/import/inspect', headers: admin, payload: { path } });
    const res = await inspect(file);
    expect(res.statusCode).toBe(200);
    const p = res.json() as Preview;
    expect(p.source).toBe('muse');
    expect(p.pieces.map((x) => x.text)).toEqual(['Upbeat.']);
    expect(p.skipped.map((s) => s.path)).toEqual(['home/hatch/.ssh/id_ed25519']);

    const folder = await inspect(join(dir, 'openclaw'));
    expect((folder.json() as Preview).pieces.some((x) => x.kind === 'personality')).toBe(true);

    mkdirSync(join(dir, 'home'), { recursive: true });
    expect((await inspect(join(dir, 'home'))).statusCode).toBe(400);
    writeFileSync(join(dir, 'notes.txt'), 'hello');
    expect((await inspect(join(dir, 'notes.txt'))).statusCode).toBe(400);
    expect((await inspect(join(dir, 'gone.zip'))).statusCode).toBe(404);
  });
});
