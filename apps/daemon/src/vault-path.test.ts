import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultVaultPath } from './vault.ts';

const saved = { ...process.env };
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mw-vault-path-'));
  process.env.OFFIVELLE_HOME = home;
  process.env.HOME = home;
  delete process.env.OFFIVELLE_VAULT;
  delete process.env.OFFIVELLE_RESOURCES;
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(home, { recursive: true, force: true });
});

describe('where company memory lives', () => {
  it('is outside Documents for a new desktop install (no permission prompt)', () => {
    process.env.OFFIVELLE_RESOURCES = '/Applications/Offivelle.app/Contents/Resources/myworld';
    expect(defaultVaultPath()).toBe(join(homedir(), 'Offivelle Vault'));
  });

  it('stays in Documents when run from source', () => {
    expect(defaultVaultPath()).toBe(join(homedir(), 'Documents', 'Offivelle Vault'));
  });

  it('keeps a vault made before the app was renamed (MY-WORLD Vault)', () => {
    mkdirSync(join(homedir(), 'Documents', 'MY-WORLD Vault'), { recursive: true });
    expect(defaultVaultPath()).toBe(join(homedir(), 'Documents', 'MY-WORLD Vault'));
  });

  it('never moves once chosen — even when the same world later runs in the app', () => {
    const first = defaultVaultPath();
    expect(readFileSync(join(home, 'runtime', 'vault-path'), 'utf8').trim()).toBe(first);
    process.env.OFFIVELLE_RESOURCES = '/Applications/Offivelle.app/Contents/Resources/myworld';
    expect(defaultVaultPath()).toBe(first);
  });

  it('follows OFFIVELLE_VAULT when set', () => {
    process.env.OFFIVELLE_VAULT = '/tmp/elsewhere';
    expect(defaultVaultPath()).toBe('/tmp/elsewhere');
  });
});
