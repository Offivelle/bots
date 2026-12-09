import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addWorld,
  adoptLegacy,
  grouped,
  loadRegistry,
  nextPorts,
  parseRegistry,
  phonePort,
  type Registry,
  saveRegistry,
  vaultFolder,
} from './worlds.ts';

/** Paths as this system writes them (Windows uses backslashes). */
const HOME = join('/Users/me', '.offivelle');
const USER = join('/Users/me');

/** Several companies: the list of worlds the desktop app runs side by side. */
describe('the list of companies and projects', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mw-worlds-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('adopts the world that was already here, exactly as it was', () => {
    const reg = adoptLegacy('Acme Studio');
    expect(reg.companies).toEqual([{ id: expect.stringMatching(/^[a-z0-9]{6}$/), name: 'Acme Studio' }]);
    expect(reg.worlds).toEqual([
      {
        id: reg.active,
        legacy: true,
        companyId: reg.companies[0]?.id,
        project: 'Main',
        home: null, // its usual data folder, not moved
        vault: null, // the vault it remembers
        ports: null,
        paused: false,
      },
    ]);
    expect(adoptLegacy('  ').companies[0]?.name).toBe('My company');
  });

  it('saves it whole, for the owner only, and reads it back', () => {
    const file = join(dir, 'worlds.json');
    const reg = adoptLegacy('Acme');
    saveRegistry(file, reg);
    expect(loadRegistry(file)).toEqual(reg);
    // (Windows has no owner-only file modes.)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(['worlds.json']);
  });

  it('sets a damaged file aside instead of throwing it away', () => {
    const file = join(dir, 'worlds.json');
    writeFileSync(file, '{"version":1,"companies":[');
    expect(loadRegistry(file, 1234)).toBeNull();
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(join(dir, 'worlds.json.broken-1234'), 'utf8')).toBe('{"version":1,"companies":[');
    expect(loadRegistry(join(dir, 'none.json'))).toBeNull();
  });

  it('keeps only sensible entries (an odd id never reaches a cookie or container name)', () => {
    const reg = adoptLegacy('Acme');
    const text = JSON.stringify({
      ...reg,
      worlds: [...reg.worlds, { ...reg.worlds[0], id: '../evil', legacy: false }],
      active: 'nope00',
    });
    const parsed = parseRegistry(text) as Registry;
    expect(parsed.worlds.map((w) => w.id)).toEqual([reg.active]);
    expect(parsed.active).toBe(reg.active);
    expect(parseRegistry('{"version":2}')).toBeNull();
    // Two "first worlds" can't both keep the old names.
    expect(
      parseRegistry(JSON.stringify({ ...reg, worlds: [reg.worlds[0], { ...reg.worlds[0], id: 'abcdef' }] })),
    ).toBeNull();
  });

  it('a new project: its own folder, vault and ports, in a new or existing company', () => {
    const start = adoptLegacy('Acme');
    const exists = () => false;
    const one = addWorld(start, {
      company: { id: start.companies[0]?.id as string },
      project: 'Website',
      homeBase: HOME,
      vaultBase: USER,
      exists,
    });
    expect(one.world).toMatchObject({
      companyId: start.companies[0]?.id,
      project: 'Website',
      home: join(HOME, 'worlds', one.world.id),
      vault: join(USER, 'Offivelle Vault – Acme – Website'),
      ports: { daemon: 7440, web: 7441 }, // the first world keeps 7430/7431
      paused: false,
    });
    expect(one.world.legacy).toBeUndefined();
    const two = addWorld(one.reg, {
      company: { name: 'Client: Bakery / Co' },
      project: 'Main',
      homeBase: HOME,
      vaultBase: USER,
      exists,
    });
    expect(two.company.name).toBe('Client: Bakery / Co');
    expect(two.world.vault).toBe(join(USER, 'Offivelle Vault – Client Bakery Co – Main'));
    expect(two.world.ports).toEqual({ daemon: 7450, web: 7451 });
    expect(grouped(two.reg).map((g) => [g.company.name, g.worlds.map((w) => w.project)])).toEqual([
      ['Acme', ['Main', 'Website']],
      ['Client: Bakery / Co', ['Main']],
    ]);
    expect(() =>
      addWorld(two.reg, {
        company: { id: two.company.id },
        project: 'main',
        homeBase: '/h',
        vaultBase: '/v',
        exists,
      }),
    ).toThrow(/already has a project called main/);
    expect(() =>
      addWorld(two.reg, { company: { name: ' ' }, project: 'x', homeBase: '/h', vaultBase: '/v', exists }),
    ).toThrow(/company a name/);
  });

  it('ports: the first free pair from 7430, one every 10; a vault name never repeats', () => {
    const reg = adoptLegacy('Acme');
    expect(nextPorts(reg)).toEqual({ daemon: 7440, web: 7441 });
    const legacy = reg.worlds[0];
    if (!legacy) throw new Error('no world');
    const moved: Registry = { ...reg, worlds: [{ ...legacy, ports: { daemon: 7440, web: 7441 } }] };
    expect(nextPorts(moved)).toEqual({ daemon: 7430, web: 7431 });
    const taken = new Set([join('/v', 'Offivelle Vault – A – B'), join('/v', 'Offivelle Vault – A – B 2')]);
    expect(vaultFolder('/v', 'A', 'B', (p) => taken.has(p))).toBe(join('/v', 'Offivelle Vault – A – B 3'));
  });

  it("each world's phone link has its own HTTPS port", () => {
    const reg = adoptLegacy('Acme');
    const legacy = reg.worlds[0];
    if (!legacy) throw new Error('no world');
    expect(phonePort(legacy)).toBe(443);
    expect(phonePort({ ...legacy, legacy: undefined, ports: { daemon: 7440, web: 7441 } })).toBe(8444);
    expect(phonePort({ ...legacy, legacy: undefined, ports: { daemon: 7460, web: 7461 } })).toBe(8446);
  });
});
