import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  childPath,
  cleanClaudeEnv,
  loadOrCreateTokens,
  packaged,
  REPO_ROOT,
  resourcesRoot,
} from './index.ts';

const saved = { ...process.env };
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mw-runtime-'));
  process.env.OFFIVELLE_HOME = home;
  delete process.env.OFFIVELLE_RESOURCES;
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(home, { recursive: true, force: true });
});

describe('resources', () => {
  it('come from the repo when run from source', () => {
    expect(resourcesRoot()).toBe(REPO_ROOT);
    expect(packaged()).toBe(false);
  });

  it('come from the app bundle in the desktop app', () => {
    process.env.OFFIVELLE_RESOURCES = '/Applications/Offivelle.app/Contents/Resources/app';
    expect(resourcesRoot()).toBe('/Applications/Offivelle.app/Contents/Resources/app');
    expect(packaged()).toBe(true);
  });
});

// (A Mac's and Linux's folders and account names; Windows keeps its own list, see WINDOWS_KEEP.)
describe.skipIf(process.platform === 'win32')('childPath', () => {
  it('adds where the official CLIs install themselves (an app opened from the Dock has only system folders)', () => {
    const dirs = childPath('/usr/bin:/bin:/usr/sbin:/sbin').split(delimiter);
    expect(dirs.slice(0, 4)).toEqual([
      join(home, 'bin'),
      join(homedir(), '.local', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ]);
    expect(dirs.slice(4)).toEqual(['/usr/bin', '/bin', '/usr/sbin', '/sbin']);
  });

  it('keeps the order of folders already on PATH', () => {
    const base = ['/usr/local/bin', '/usr/bin', join(homedir(), '.local', 'bin')].join(delimiter);
    const dirs = childPath(base).split(delimiter);
    expect(dirs).toEqual([join(home, 'bin'), '/opt/homebrew/bin', ...base.split(delimiter)]);
  });

  it('is what child CLIs get, with no API keys passed through', () => {
    process.env.PATH = '/usr/bin:/bin';
    process.env.ANTHROPIC_API_KEY = 'sk-should-not-leak';
    process.env.OPENAI_API_KEY = 'sk-should-not-leak';
    const env = cleanClaudeEnv();
    expect(env.PATH).toBe(childPath('/usr/bin:/bin'));
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });

  it('always names the person, so Claude Code can find its sign-in in the keychain', () => {
    delete process.env.USER;
    delete process.env.LOGNAME;
    delete process.env.HOME;
    const env = cleanClaudeEnv();
    expect(env.USER).toBe(userInfo().username);
    expect(env.LOGNAME).toBe(userInfo().username);
    expect(env.HOME).toBe(homedir());
  });

  it('keeps what Windows programs need to start, and still no keys', () => {
    process.env.SystemRoot = 'C:\\Windows';
    process.env.USERPROFILE = 'C:\\Users\\dana';
    process.env.APPDATA = 'C:\\Users\\dana\\AppData\\Roaming';
    process.env.ANTHROPIC_API_KEY = 'sk-should-not-leak';
    const env = cleanClaudeEnv(false, 'win32');
    expect(env.SystemRoot).toBe('C:\\Windows');
    expect(env.USERPROFILE).toBe('C:\\Users\\dana');
    expect(env.APPDATA).toBe('C:\\Users\\dana\\AppData\\Roaming');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    // On a Mac or Linux these stay out.
    expect(cleanClaudeEnv(false, 'darwin').SystemRoot).toBeUndefined();
  });

  it('finds a CLI that only exists in Offivelle Bots’ own bin folder', () => {
    mkdirSync(join(home, 'bin'));
    writeFileSync(join(home, 'bin', 'codex'), '#!/bin/sh\n', { mode: 0o755 });
    expect(childPath('/usr/bin').split(delimiter)[0]).toBe(join(home, 'bin'));
  });
});

describe('sign-in tokens', () => {
  it('are made once and read back the same', () => {
    const first = loadOrCreateTokens();
    expect(first.admin).toMatch(/.{20,}/);
    expect(loadOrCreateTokens()).toEqual(first);
  });

  it('are made anew when the file is damaged, and the damaged file is kept aside', () => {
    const runtime = join(home, 'runtime');
    mkdirSync(runtime, { recursive: true });
    for (const damaged of ['{"admin":"abc', '', '{"admin":"only-half"}', 'null', '[1,2]']) {
      for (const f of readdirSync(runtime)) rmSync(join(runtime, f));
      writeFileSync(join(runtime, 'tokens.json'), damaged);
      const made = loadOrCreateTokens();
      expect(made.admin).toMatch(/.{20,}/);
      expect(made.ingest).toMatch(/.{20,}/);
      expect(loadOrCreateTokens()).toEqual(made);
      expect(readdirSync(runtime).filter((f) => f.startsWith('tokens.json.broken-'))).toHaveLength(1);
    }
  });
});
