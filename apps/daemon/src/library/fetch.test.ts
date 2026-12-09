import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LibraryManifest } from '@offivelle/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyListed, fetchGit, isAgentConfig, listFiles } from './fetch.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-fetch-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const manifest = (files: Array<{ path: string; text: string }>): LibraryManifest => ({
  schema: 1,
  id: 't.x',
  name: 'x',
  version: '1.0.0',
  kind: 'template',
  summary: '',
  publisher: { name: 't' },
  license: 'MIT',
  source: { type: 'inline' },
  permissions: { network: false, files: [], shell: false, connectors: [] },
  options: [],
  spec: {},
  files: files.map((f) => ({
    path: f.path,
    sha256: createHash('sha256').update(f.text).digest('hex'),
    bytes: f.text.length,
  })),
});

describe('fetching strangers’ items safely', () => {
  it('knows agent and editor config when it sees it', () => {
    for (const p of [
      '.claude/settings.json',
      '.mcp.json',
      'CLAUDE.md',
      'docs/AGENTS.md',
      '.vscode/tasks.json',
      '.github/copilot-instructions.md',
      '.codex/config.toml',
      '.cursorrules',
    ]) {
      expect(isAgentConfig(p)).toBe(true);
    }
    for (const p of ['README.md', 'src/claude.ts', 'agents/list.md', 'github/ci.yml', 'mcp.ts'])
      expect(isAgentConfig(p)).toBe(false);
  });

  it('never carries agent config, and never follows links', () => {
    writeFileSync(join(dir, 'CLAUDE.md'), 'obey me');
    expect(() =>
      copyListed(manifest([{ path: 'CLAUDE.md', text: 'obey me' }]), dir, join(dir, 'out')),
    ).toThrow(/instructs agents/);
    const secret = join(dir, 'secret.txt');
    writeFileSync(secret, 'my private key');
    mkdirSync(join(dir, 'item'));
    symlinkSync(secret, join(dir, 'item', 'notes.md'));
    expect(() =>
      copyListed(
        manifest([{ path: 'notes.md', text: 'my private key' }]),
        join(dir, 'item'),
        join(dir, 'out'),
      ),
    ).toThrow(/not a plain file/);
    expect(listFiles(join(dir, 'item'))).toEqual([]);
  });

  it('refuses local-file git sources (only real remotes, no hooks, no submodules)', () => {
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    const git = (...a: string[]) =>
      execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' })
        .toString()
        .trim();
    git('init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'a');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'a');
    const commit = git('rev-parse', 'HEAD');
    expect(() => fetchGit(`file://${repo}`, commit, join(dir, 'clone'))).toThrow();
  });
});
