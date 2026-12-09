import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { languageName, renderBrief, writeOwnBrief } from './brief.ts';
import { ownBriefPath } from './persona.ts';

const saved = { ...process.env };
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mw-brief-'));
  process.env.OFFIVELLE_HOME = home;
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(home, { recursive: true, force: true });
});

describe('the owner brief', () => {
  it("says only what the owner said, and asks to ask about what's missing", () => {
    const text = renderBrief({ business: 'We fix bikes in Utrecht.' }, 'Spoke & Co');
    expect(text).toContain('# Company brief — Spoke & Co');
    expect(text).toContain('We fix bikes in Utrecht.');
    expect(text).toContain('Not said yet — ask the owner');
    expect(text).not.toContain('Write to them in');
  });

  it('fits a personal setup and the owner’s language', () => {
    const text = renderBrief(
      { business: 'I write a newsletter about birds.', personal: true, ownerName: 'Kenji', language: 'ja' },
      "Kenji's World",
    );
    expect(text).toContain('Who I am and what I do');
    expect(text).toContain('The owner is Kenji. Write to them in Japanese');
    expect(text).toContain('personal setup, not a business');
    expect(languageName('es')).toBe('Spanish');
    expect(languageName(undefined)).toBeUndefined();
  });

  it('is saved where only the owner can read it', () => {
    writeOwnBrief('# Brief\n');
    if (process.platform !== 'win32') expect(statSync(ownBriefPath()).mode & 0o777).toBe(0o600); // (Windows has no such permission bits)
  });
});
