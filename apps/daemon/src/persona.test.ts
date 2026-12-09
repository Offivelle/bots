import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '@offivelle/runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { briefPath, ownBriefPath, readBrief } from './persona.ts';

const saved = { ...process.env };
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mw-brief-'));
  process.env.OFFIVELLE_HOME = home;
  delete process.env.OFFIVELLE_RESOURCES;
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(home, { recursive: true, force: true });
});

describe('company brief', () => {
  it("is the owner's own once onboarding wrote it", () => {
    mkdirSync(join(home, 'company'));
    writeFileSync(ownBriefPath(), '# Bloom Bakery\nWe bake sourdough in Lisbon.\n');
    expect(briefPath()).toBe(ownBriefPath());
    expect(readBrief()).toContain('Bloom Bakery');
  });

  it("is Offivelle Bots' own brief in a source checkout without one", () => {
    expect(briefPath()).toBe(join(REPO_ROOT, 'world/company/BRIEF.md'));
  });

  it("is empty in the desktop app until the owner writes theirs (never another company's)", () => {
    process.env.OFFIVELLE_RESOURCES = '/Applications/Offivelle.app/Contents/Resources/app';
    expect(briefPath()).toBeNull();
    expect(readBrief()).toBe('');
  });
});
