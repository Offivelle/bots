import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { plainFailure, testBrain } from './brain-test.ts';

/** "Test it": one tiny real turn, and what went wrong in words the owner can act on. */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');

let dir: string;
const commands = (claude: object = {}, codex: object = {}) => {
  writeFileSync(join(dir, 'claude.json'), JSON.stringify(claude));
  writeFileSync(join(dir, 'codex.json'), JSON.stringify(codex));
  return {
    claude: [process.execPath, FAKE_CLAUDE, `--state=${join(dir, 'claude.json')}`],
    codex: [process.execPath, FAKE_CODEX, `--state=${join(dir, 'codex.json')}`],
  };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-braintest-'));
  process.env.OFFIVELLE_HOME = join(dir, 'home');
  process.env.CODEX_HOME = join(dir, 'codex-home');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the tool’s own error, in plain words', () => {
  it('tells a used-up limit, a model the plan lacks, a lost sign-in and no internet apart', () => {
    expect(plainFailure('claude', 'Claude AI usage limit reached|1790000000')).toMatchObject({
      fix: 'wait',
      why: expect.stringContaining('limit is used up for now'),
    });
    expect(
      plainFailure(
        'codex',
        "The 'gpt-6-pro' model is not supported when using Codex with a ChatGPT account.",
      ),
    ).toMatchObject({ fix: 'model', why: expect.stringContaining('does not include the model') });
    expect(plainFailure('claude', 'Invalid API key · Please run /login')).toMatchObject({
      fix: 'claude-login',
    });
    expect(plainFailure('codex', '401 Unauthorized')).toMatchObject({ fix: 'codex-login' });
    expect(plainFailure('claude', "error: unknown option '--restricted'").why).toContain('was updated');
    expect(plainFailure('codex', 'stream error: error sending request: ENOTFOUND chatgpt.com').why).toContain(
      'could not be reached',
    );
    expect(plainFailure('claude', '').why).toBe('Claude stopped without an answer.');
    // Nothing secret is repeated.
    expect(
      plainFailure(
        'claude',
        'boom sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      ).why,
    ).not.toContain('sk-ant-api03');
  });
});

describe('a tiny real turn', () => {
  it('both brains answer, and nothing is left behind', async () => {
    const c = commands();
    expect(await testBrain('claude', c)).toMatchObject({ ok: true });
    expect(await testBrain('codex', c)).toMatchObject({ ok: true });
    const tmp = join(dir, 'home', 'tmp');
    expect(existsSync(tmp) ? readdirSync(tmp) : []).toEqual([]);
  });

  it('says what to do when the brain is not signed in, without starting a turn', async () => {
    const c = commands({ auth: 'none' }, { auth: 'apikey' });
    expect(await testBrain('claude', c)).toMatchObject({
      ok: false,
      fix: 'claude-login',
      why: 'Claude is not signed in yet.',
    });
    expect(await testBrain('codex', c)).toMatchObject({ ok: false, fix: 'codex-login' });
    expect(await testBrain('claude', commands({ auth: 'console' }))).toMatchObject({
      ok: false,
      why: expect.stringContaining('not to your Claude plan'),
    });
  });

  it('a sign-in that looks fine and a first turn that still fails: the reason is given in plain words', async () => {
    const c = commands(
      { fail: 'Claude AI usage limit reached' },
      { fail: "The 'gpt-6-pro' model is not supported when using Codex with a ChatGPT account." },
    );
    expect(await testBrain('claude', c)).toMatchObject({ ok: false, fix: 'wait' });
    expect(await testBrain('codex', c)).toMatchObject({
      ok: false,
      fix: 'model',
      why: 'Your ChatGPT plan does not include the model that is chosen. Pick another model in Brains.',
    });
    // The tool was updated and dropped an option the turn needs.
    const old = await testBrain('claude', commands({ reject: '--restricted' }));
    expect(old.ok).toBe(false);
    expect(old.why).toContain('was updated and no longer understands Offivelle Bots');
  });
});
