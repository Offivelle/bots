import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportWorld, importWorld } from './transfer.ts';

let base: string;
const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'offivelle-transfer-'));
  const home = join(base, 'mac', '.offivelle');
  put(join(home, 'world.db'), 'SQLITE-PRETEND');
  put(join(home, 'brief.md'), '# Our company');
  put(join(home, 'workspaces', 'ceo', 'plan.md'), 'the plan');
  put(join(home, 'workspaces', 'ceo', 'node_modules', 'x', 'big.js'), 'skip me');
  put(join(home, 'automations', 'auto-1', 'approved', 'report.mjs'), 'console.log(1)');
  put(join(home, 'automations', 'auto-1', 'run', 'junk.txt'), 'skip me');
  put(join(home, 'runtime', 'tokens.json'), '{"admin":"never-travels"}');
  put(join(home, 'runtime', 'connectors', 'notion.json'), '{"oauth":"secret"}');
  put(join(home, 'props', 'p1', 'model.glb'), 'GLB');
  const vault = join(base, 'mac', 'MY-WORLD Vault');
  put(join(vault, 'Journal', '2026-10-06.md'), '- 09:00 something happened');
  put(join(vault, '.myworld', 'vault.json'), '{}');
  put(join(vault, '.myworld', 'index.db'), 'rebuilt later');
  put(join(vault, '.git', 'HEAD'), 'ref: refs/heads/main');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

const mac = () => ({ home: join(base, 'mac', '.offivelle'), vault: join(base, 'mac', 'MY-WORLD Vault') });
const server = () => ({
  home: join(base, 'server', '.offivelle'),
  vault: join(base, 'server', 'MY-WORLD Vault'),
});

describe('moving a world (encrypted export / import)', () => {
  it('moves history, folders, automations, objects and the vault — not tokens or caches', async () => {
    const out = join(base, 'world.mwx');
    const res = await exportWorld(out, 'correct horse battery', {
      db: join(mac().home, 'world.db'),
      home: mac().home,
      vault: mac().vault,
    });
    expect(res.files).toBeGreaterThanOrEqual(7);
    if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600); // (Windows has no such permission bits)
    // Encrypted: nothing readable inside.
    const raw = readFileSync(out);
    expect(raw.includes(Buffer.from('the plan'))).toBe(false);
    expect(raw.includes(Buffer.from('SQLITE-PRETEND'))).toBe(false);

    const done = await importWorld(out, 'correct horse battery', server());
    expect(done.files).toBe(res.files);
    const s = server();
    expect(readFileSync(join(s.home, 'world.db'), 'utf8')).toBe('SQLITE-PRETEND');
    expect(readFileSync(join(s.home, 'brief.md'), 'utf8')).toBe('# Our company');
    expect(readFileSync(join(s.home, 'workspaces', 'ceo', 'plan.md'), 'utf8')).toBe('the plan');
    expect(readFileSync(join(s.home, 'automations', 'auto-1', 'approved', 'report.mjs'), 'utf8')).toBe(
      'console.log(1)',
    );
    expect(readFileSync(join(s.home, 'props', 'p1', 'model.glb'), 'utf8')).toBe('GLB');
    expect(readFileSync(join(s.vault, 'Journal', '2026-10-06.md'), 'utf8')).toContain('something happened');
    expect(existsSync(join(s.vault, '.myworld', 'vault.json'))).toBe(true);
    // Never: tokens, keys (unless asked), caches, run folders, git, the search index.
    expect(existsSync(join(s.home, 'runtime', 'tokens.json'))).toBe(false);
    expect(existsSync(join(s.home, 'runtime', 'connectors', 'notion.json'))).toBe(false);
    expect(existsSync(join(s.home, 'workspaces', 'ceo', 'node_modules'))).toBe(false);
    expect(existsSync(join(s.home, 'automations', 'auto-1', 'run'))).toBe(false);
    expect(existsSync(join(s.vault, '.git'))).toBe(false);
    expect(existsSync(join(s.vault, '.myworld', 'index.db'))).toBe(false);
  });

  it('brings connector keys and the vault history only when asked', async () => {
    const out = join(base, 'keys.mwx');
    await exportWorld(out, 'correct horse battery', {
      db: join(mac().home, 'world.db'),
      home: mac().home,
      vault: mac().vault,
      withKeys: true,
      withHistory: true,
    });
    await importWorld(out, 'correct horse battery', server());
    expect(readFileSync(join(server().home, 'runtime', 'connectors', 'notion.json'), 'utf8')).toContain(
      'secret',
    );
    expect(existsSync(join(server().vault, '.git', 'HEAD'))).toBe(true);
    expect(existsSync(join(server().home, 'runtime', 'tokens.json'))).toBe(false);
  });

  it('refuses a wrong password or a changed file, and writes nothing', async () => {
    const out = join(base, 'world.mwx');
    await exportWorld(out, 'correct horse battery', { db: join(mac().home, 'world.db'), home: mac().home });
    await expect(importWorld(out, 'wrong password!', server())).rejects.toThrow(/wrong password/);
    expect(existsSync(join(server().home, 'world.db'))).toBe(false);

    const raw = readFileSync(out);
    raw[raw.length - 40] = (raw[raw.length - 40] ?? 0) ^ 0xff;
    writeFileSync(out, raw);
    await expect(importWorld(out, 'correct horse battery', server())).rejects.toThrow();
    expect(existsSync(join(server().home, 'world.db'))).toBe(false);
    await expect(
      exportWorld(join(base, 'x.mwx'), 'short', { db: join(mac().home, 'world.db'), home: mac().home }),
    ).rejects.toThrow(/8 characters/);
  });

  it("won't replace a world unless told to, and then keeps the old one aside", async () => {
    const out = join(base, 'world.mwx');
    await exportWorld(out, 'correct horse battery', {
      db: join(mac().home, 'world.db'),
      home: mac().home,
      vault: mac().vault,
    });
    put(join(server().home, 'world.db'), 'OLD SERVER WORLD');
    await expect(importWorld(out, 'correct horse battery', server())).rejects.toThrow(/already a world/);
    const done = await importWorld(out, 'correct horse battery', { ...server(), force: true });
    expect(readFileSync(join(server().home, 'world.db'), 'utf8')).toBe('SQLITE-PRETEND');
    expect(readFileSync(join(done.replaced as string, 'world.db'), 'utf8')).toBe('OLD SERVER WORLD');
  });
});
