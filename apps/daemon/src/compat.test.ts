import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_OPTIONS,
  CODEX_OPTIONS,
  claudeCompat,
  codexCompat,
  forgetCompat,
  helpLists,
  missingOptions,
  newerThan,
} from './compat.ts';
import { codexArgs, runArgs } from './runner.ts';

const fake = (name: string) => fileURLToPath(new URL(`../test/fake-${name}.mjs`, import.meta.url));
/** A stand-in CLI whose answers come from a state file. */
function standIn(name: 'claude' | 'codex', state: object): string[] {
  const file = join(mkdtempSync(join(tmpdir(), 'mw-compat-')), 'state.json');
  writeFileSync(file, JSON.stringify(state));
  return [process.execPath, fake(name), `--state=${file}`];
}

describe('reading a tool’s option list', () => {
  const help = [
    'Options:',
    '  --add-dir <directories...>            Additional directories',
    '  --append-system-prompt <prompt>       Append a system prompt to the default',
    '                                        via: --system-prompt[-file], --append-system-prompt[-file], --add-dir',
    '  -p, --print                           Print response and exit',
    '  --model <model>                       Model for the session',
    '  --model-fallback <model>              Another option that only starts the same',
  ].join('\n');

  it('finds options written plainly, with a value, with a short form, and folded into another', () => {
    for (const o of [
      '--add-dir',
      '--append-system-prompt',
      '-p',
      '--print',
      '--model',
      '--append-system-prompt-file',
    ]) {
      expect(helpLists(help, o), o).toBe(true);
    }
  });

  it('is not fooled by an option that only starts or ends the same', () => {
    expect(helpLists(help, '--mod')).toBe(false);
    expect(helpLists(help, '--fallback')).toBe(false);
    expect(helpLists('  --model-fallback <model>', '--model')).toBe(false);
    expect(missingOptions(help, ['--model', '--effort', '--tools'])).toEqual(['--effort', '--tools']);
  });

  it('compares versions number by number', () => {
    expect(newerThan('2.1.326', '2.1.325')).toBe(true);
    expect(newerThan('2.10.0', '2.9.9')).toBe(true);
    expect(newerThan('2.1.325', '2.1.325')).toBe(false);
    expect(newerThan('0.160.1', '0.169.0')).toBe(false);
    expect(newerThan(undefined, '1.0.0')).toBe(false);
  });
});

describe('the options the runner passes are the ones that get checked', () => {
  const agent = {
    id: 'a',
    name: 'A',
    kind: 'managed',
    provider: 'claude',
    toolTier: 'full',
    model: 'opus',
    effort: 'high',
  };

  it('Claude: every option runArgs produces is on the list', () => {
    const args = runArgs(agent as never, '/tmp/persona.md', { mcpTools: ['team'], addDirs: ['/tmp/x'] });
    const used = args.filter((a) => /^--?[a-zA-Z]/.test(a) && !a.includes(','));
    for (const option of used) expect(CLAUDE_OPTIONS as readonly string[], option).toContain(option);
  });

  it('Codex: every option codexArgs produces is on the list', () => {
    const args = codexArgs({ ...agent, provider: 'codex', model: 'default', effort: 'default' } as never, {
      mcpUrl: 'http://127.0.0.1:1/mcp',
      persona: 'x',
      writableDirs: ['/tmp/x'],
      apiKey: true,
    });
    const used = args.filter((a) => /^--?[a-zA-Z][\w-]*$/.test(a));
    for (const option of used) expect(CODEX_OPTIONS as readonly string[], option).toContain(option);
  });
});

describe('checking an installed tool', () => {
  beforeEach(() => forgetCompat());

  it('says ok when the tool lists everything, and notes a version newer than tested', async () => {
    expect(await claudeCompat(standIn('claude', {}))).toEqual({
      state: 'ok',
      version: '2.1.322',
      missing: [],
      newer: false,
    });
    expect(await claudeCompat(standIn('claude', { version: '9.0.0' }))).toMatchObject({
      state: 'ok',
      newer: true,
    });
    expect(await codexCompat(standIn('codex', {}))).toMatchObject({
      state: 'ok',
      version: '0.160.1',
      missing: [],
    });
  });

  it('names the option a newer tool no longer has', async () => {
    expect(await claudeCompat(standIn('claude', { version: '9.1.0', reject: '--restricted' }))).toEqual({
      state: 'broken',
      version: '9.1.0',
      missing: ['--restricted'],
      newer: true,
    });
    expect(await codexCompat(standIn('codex', { reject: '--ignore-user-config' }))).toMatchObject({
      state: 'broken',
      missing: ['--ignore-user-config'],
    });
  });

  it('does not guess when the tool is not there', async () => {
    expect(await claudeCompat(['/nonexistent/claude'])).toEqual({
      state: 'unknown',
      missing: [],
      newer: false,
    });
  });
});
