import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { onClaudePlan, onPath, parseClaudeAuth, pickCodexModel } from './system.ts';

describe('Claude sign-in report', () => {
  it('keeps only whether, how and which plan — never the email or account ids', () => {
    const auth = parseClaudeAuth(
      JSON.stringify({
        loggedIn: true,
        authMethod: 'claude.ai',
        apiProvider: 'firstParty',
        subscriptionType: 'max',
        email: 'owner@example.com',
        orgId: 'org-123',
        orgName: 'Owner',
      }),
    );
    expect(auth).toEqual({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' });
    expect(onClaudePlan(auth)).toBe(true);
  });

  it('treats a Console (API billing) sign-in as not on the plan', () => {
    expect(onClaudePlan(parseClaudeAuth('{"loggedIn":true,"authMethod":"console"}'))).toBe(false);
  });

  it('treats anything unreadable as signed out', () => {
    expect(parseClaudeAuth('')).toEqual({ loggedIn: false });
    expect(parseClaudeAuth('Not logged in')).toEqual({ loggedIn: false });
    expect(onClaudePlan(parseClaudeAuth('{"loggedIn":"yes"}'))).toBe(false);
  });
});

describe('the Codex model to ask for', () => {
  const offered = [
    { id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra', efforts: ['low', 'medium', 'high', 'xhigh', 'ultra'] },
  ];

  it('keeps a model and effort Codex offers', () => {
    expect(pickCodexModel({ model: 'gpt-5.6-terra', effort: 'ultra' }, offered)).toEqual({
      model: 'gpt-5.6-terra',
      effort: 'ultra',
    });
  });

  it('drops a model Codex no longer offers, so Codex uses its own default instead of failing', () => {
    expect(pickCodexModel({ model: 'gpt-6-astra', effort: 'xhigh' }, offered)).toEqual({ effort: 'xhigh' });
  });

  it('keeps an effort only where the model in use accepts it', () => {
    expect(pickCodexModel({ model: 'gpt-6-luna', effort: 'ultra' }, offered)).toEqual({
      model: 'gpt-6-luna',
    });
    // No model named: Codex picks one, so the effort must suit all of them.
    expect(pickCodexModel({ effort: 'ultra' }, offered)).toEqual({});
    expect(pickCodexModel({ effort: 'high' }, offered)).toEqual({ effort: 'high' });
  });

  it('passes the wish unchanged while Codex has not listed its models yet', () => {
    expect(pickCodexModel({ model: 'anything', effort: 'max' }, [])).toEqual({
      model: 'anything',
      effort: 'max',
    });
    expect(pickCodexModel({}, offered)).toEqual({});
  });
});

describe('finding a program in the folders programs are looked for', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-path-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const sep = process.platform === 'win32' ? ';' : ':';

  it('finds it in any of the folders, and says so when it is nowhere', () => {
    const a = join(dir, 'a');
    const b = join(dir, 'b');
    mkdirSync(a);
    mkdirSync(b);
    writeFileSync(join(b, 'ollama'), '');
    expect(
      onPath('ollama', { PATH: [a, b].join(sep) }, process.platform === 'win32' ? 'win32' : 'linux'),
    ).toBe(join(b, 'ollama'));
    expect(onPath('nothing-like-it', { PATH: [a, b].join(sep) })).toBeUndefined();
    expect(onPath('ollama', { PATH: '' })).toBeUndefined();
  });

  it('on Windows tries the endings programs have there', () => {
    const c = join(dir, 'c');
    mkdirSync(c);
    writeFileSync(join(c, 'ollama.EXE'), '');
    // (Windows separates the folders with a semicolon.)
    expect(onPath('ollama', { PATH: `${join(dir, 'a')};${c}`, PATHEXT: '.COM;.EXE' }, 'win32')).toBe(
      join(c, 'ollama.EXE'),
    );
  });

  it('a full path is only checked, not searched for', () => {
    const file = join(dir, 'b', 'ollama');
    expect(onPath(file, { PATH: '' })).toBe(file);
    expect(onPath(join(dir, 'b', 'missing'), { PATH: join(dir, 'b') })).toBeUndefined();
  });
});
