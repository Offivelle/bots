import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteName, Vault } from './vault.ts';

let base: string;
let vault: Vault;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'offivelle-vault-'));
  vault = new Vault(join(base, 'MY-WORLD Vault'), { git: false });
  vault.ensure('Test Co');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('vault', () => {
  it("refuses the owner's own vaults", () => {
    expect(() => new Vault(join(base, 'THEORIST Brain'))).toThrow(/your own vaults/);
    expect(() => new Vault(join(base, 'THEORIST Brain', 'sub'))).toThrow();
    const other = join(base, 'Other');
    mkdirSync(join(other, '.obsidian'), { recursive: true });
    expect(() => new Vault(other)).toThrow(/another Obsidian vault/);
  });

  it('creates its folders, README and marker', () => {
    expect(readFileSync(join(vault.root, 'README.md'), 'utf8')).toContain('Test Co');
    expect(JSON.parse(readFileSync(join(vault.root, '.offivelle', 'vault.json'), 'utf8'))).toMatchObject({
      createdBy: 'Offivelle',
    });
    // Our own vault passes the guard once it has the marker, even with Obsidian settings.
    mkdirSync(join(vault.root, '.obsidian'));
    expect(() => new Vault(vault.root)).not.toThrow();
  });

  it('a vault made before the rename keeps working: its .myworld folder becomes .offivelle', () => {
    const old = join(base, 'Old Vault');
    mkdirSync(join(old, '.myworld'), { recursive: true });
    mkdirSync(join(old, '.obsidian'));
    writeFileSync(join(old, '.myworld', 'vault.json'), '{"createdBy":"Offivelle"}');
    writeFileSync(join(old, '.myworld', 'state.json'), '{"Memory/a.md":"x"}');
    const v = new Vault(old, { git: false });
    v.ensure('Test Co');
    expect(readFileSync(join(old, '.offivelle', 'state.json'), 'utf8')).toContain('Memory/a.md');
    expect(existsSync(join(old, '.myworld'))).toBe(false);
  });

  it("never overwrites the owner's edits", async () => {
    await vault.replace('Agents/Mia.md', '# Mia v1\n', 'profile');
    await vault.replace('Agents/Mia.md', '# Mia v2\n', 'profile');
    expect(vault.read('Agents/Mia.md')).toBe('# Mia v2\n');
    writeFileSync(join(vault.root, 'Agents/Mia.md'), '# Mia — my notes\n');
    const where = await vault.replace('Agents/Mia.md', '# Mia v3\n', 'profile');
    expect(where).toBe('Agents/Mia (update).md');
    expect(vault.read('Agents/Mia.md')).toBe('# Mia — my notes\n');
  });

  it('appends to the journal, keeps new notes unique, and searches memory first', async () => {
    await vault.append('Journal/2026-10-06.md', '- 10:00 one', '# 2026-10-06\n\n', 'j');
    await vault.append('Journal/2026-10-06.md', '- 11:00 two', '# 2026-10-06\n\n', 'j');
    expect(vault.read('Journal/2026-10-06.md')).toBe('# 2026-10-06\n- 10:00 one\n- 11:00 two\n');
    expect(
      await vault.create('Memory/Brand voice.md', 'Warm, short sentences. Brand voice rules.', 'm'),
    ).toBe('Memory/Brand voice.md');
    expect(await vault.create('Memory/Brand voice.md', 'again', 'm')).toBe('Memory/Brand voice 2.md');
    await vault.create('Deliverables/Mkt/brand.md', 'brand voice draft mentioned once', 'd');
    const hits = vault.search('brand voice');
    expect(hits[0]?.path.startsWith('Memory/')).toBe(true);
    expect(hits.some((h) => h.path === 'Deliverables/Mkt/brand.md')).toBe(true);
    expect(vault.read('../../etc/passwd')).toBeNull();
  });

  it('ranks with the full-text index and sees notes edited outside Offivelle Bots', async () => {
    await vault.create(
      'Deliverables/Sales/Pricing plan.md',
      'Three tiers: starter, team, enterprise pricing.',
      'd',
    );
    await vault.create('Memory/Pricing.md', 'Never discount the enterprise tier.', 'm');
    const hits = vault.search('enterprise pricing');
    expect(hits[0]?.path).toBe('Memory/Pricing.md');
    expect(hits.some((h) => h.path === 'Deliverables/Sales/Pricing plan.md')).toBe(true);
    // The owner writes a note in Obsidian; the next search finds it.
    writeFileSync(join(vault.root, 'Inbox', 'Idea.md'), 'A loyalty programme for repeat customers.');
    await new Promise((r) => setTimeout(r, 10));
    (vault as unknown as { dirty: boolean }).dirty = true;
    expect(vault.search('loyalty programme')[0]?.path).toBe('Inbox/Idea.md');
    // Word forms match each other (stemming): "prices" finds "pricing".
    expect(vault.search('prices').some((h) => h.path === 'Deliverables/Sales/Pricing plan.md')).toBe(true);
  });

  it('makes safe note names', () => {
    expect(noteName('Plan: Q4 / launch? #1')).toBe('Plan Q4 launch 1');
  });
});
