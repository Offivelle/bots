import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { agentFile, agentFolders, fileInside } from './agent-files.ts';

let home: string;
const ceo = { id: 'ceo' };

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'mw-files-')));
  mkdirSync(join(home, 'workspaces', 'ceo', 'notes'), { recursive: true });
  mkdirSync(join(home, 'workspaces', 'ceo2'), { recursive: true });
  mkdirSync(join(home, 'workspaces', 'mia'), { recursive: true });
  mkdirSync(join(home, 'runtime'), { recursive: true });
  writeFileSync(join(home, 'workspaces', 'ceo', 'plan.md'), 'the plan');
  writeFileSync(join(home, 'workspaces', 'ceo', 'notes', 'a.md'), 'a note');
  writeFileSync(join(home, 'workspaces', 'ceo2', 'other.md'), 'someone else');
  writeFileSync(join(home, 'workspaces', 'mia', 'private.md'), 'mia only');
  writeFileSync(join(home, 'runtime', 'tokens.json'), '{"admin":"SECRET"}');
});

describe('files an agent may hand over', () => {
  it('finds its own files, by a name in its folder or by their full path', () => {
    expect(agentFile(ceo, 'plan.md', home)).toBe(join(home, 'workspaces', 'ceo', 'plan.md'));
    expect(agentFile(ceo, 'notes/a.md', home)).toBe(join(home, 'workspaces', 'ceo', 'notes', 'a.md'));
    expect(agentFile(ceo, join(home, 'workspaces', 'ceo', 'plan.md'), home)).toBe(
      join(home, 'workspaces', 'ceo', 'plan.md'),
    );
  });

  it('refuses anything outside its own folders, however it is named', () => {
    for (const name of [
      '../mia/private.md',
      '../../runtime/tokens.json',
      join(home, 'runtime', 'tokens.json'),
      join(home, 'workspaces', 'mia', 'private.md'),
      // A folder whose name only starts the same is not its own.
      join(home, 'workspaces', 'ceo2', 'other.md'),
      '../ceo2/other.md',
      '/etc/hosts',
      '',
      'plan.md\0.png',
    ]) {
      expect(agentFile(ceo, name, home), name).toBeNull();
    }
  });

  it('refuses a link in its folder that points somewhere else', () => {
    symlinkSync(join(home, 'runtime', 'tokens.json'), join(home, 'workspaces', 'ceo', 'innocent.json'));
    symlinkSync(join(home, 'workspaces', 'mia'), join(home, 'workspaces', 'ceo', 'shared'));
    expect(agentFile(ceo, 'innocent.json', home)).toBeNull();
    expect(agentFile(ceo, 'shared/private.md', home)).toBeNull();
    // A link that stays inside its own folder is fine.
    symlinkSync(join(home, 'workspaces', 'ceo', 'plan.md'), join(home, 'workspaces', 'ceo', 'latest.md'));
    expect(agentFile(ceo, 'latest.md', home)).toBe(join(home, 'workspaces', 'ceo', 'plan.md'));
  });

  it('wants a file, not a folder, and something that exists', () => {
    expect(agentFile(ceo, 'notes', home)).toBeNull();
    expect(agentFile(ceo, 'missing.md', home)).toBeNull();
    expect(agentFile(undefined, 'plan.md', home)).toBeNull();
    expect(fileInside([join(home, 'workspaces', 'nobody')], 'plan.md')).toBeNull();
  });

  it('counts a project branch as the agent’s own, before its workspace', () => {
    mkdirSync(join(home, 'worktrees', 'ceo'), { recursive: true });
    writeFileSync(join(home, 'worktrees', 'ceo', 'plan.md'), 'in the project');
    const onProject = { id: 'ceo', project: '/some/repo' };
    expect(agentFolders(onProject, home)[0]).toBe(join(home, 'worktrees', 'ceo'));
    expect(agentFile(onProject, 'plan.md', home)).toBe(join(home, 'worktrees', 'ceo', 'plan.md'));
    expect(agentFile(ceo, join(home, 'worktrees', 'ceo', 'plan.md'), home)).toBeNull();
  });
});
