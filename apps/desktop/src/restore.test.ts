import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DAEMON_EXIT as RUNTIME_EXIT } from '@offivelle/runtime';
import { describe, expect, it } from 'vitest';
import { DAEMON_EXIT, newestBackup, restoreBackup } from './restore.ts';

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mw-restore-'));
  mkdirSync(join(dir, 'backups'));
  mkdirSync(join(dir, 'runtime'));
  return dir;
}

function backup(dir: string, stamp: string, content: string, ageMinutes: number): void {
  const file = join(dir, 'backups', `world-${stamp}.db`);
  writeFileSync(file, content);
  const at = new Date(Date.now() - ageMinutes * 60_000);
  utimesSync(file, at, at);
}

describe('restoring the world from a backup', () => {
  it('finds the newest backup that has something in it', () => {
    const dir = home();
    expect(newestBackup(dir)).toBeNull();
    backup(dir, '2026-11-13-0900', 'older', 3000);
    backup(dir, '2026-11-14-0900', 'newer', 1500);
    backup(dir, '2026-11-15-0900', '', 10); // an empty file is no backup
    writeFileSync(join(dir, 'backups', 'notes.txt'), 'not a backup');
    expect(newestBackup(dir)?.name).toBe('world-2026-11-14-0900.db');
    expect(newestBackup(join(dir, 'nowhere'))).toBeNull();
  });

  it('puts the backup in place and keeps the damaged file and its journal beside it', () => {
    const dir = home();
    writeFileSync(join(dir, 'world.db'), 'damaged');
    writeFileSync(join(dir, 'world.db-wal'), 'journal of the damaged file');
    backup(dir, '2026-11-14-0900', 'good world', 60);
    writeFileSync(join(dir, 'backups', 'sessions-2026-11-14-0900.json'), '{"ceo":"s1"}');
    writeFileSync(join(dir, 'runtime', 'sessions.json'), '{"ceo":"later"}');

    const found = newestBackup(dir);
    expect(found).not.toBeNull();
    if (!found) return;
    const aside = restoreBackup(dir, found, 1234);

    expect(readFileSync(join(dir, 'world.db'), 'utf8')).toBe('good world');
    expect(aside).toBe(join(dir, 'world.db.damaged-1234'));
    expect(readFileSync(aside, 'utf8')).toBe('damaged');
    expect(existsSync(join(dir, 'world.db-wal'))).toBe(false);
    expect(readFileSync(`${aside}-wal`, 'utf8')).toBe('journal of the damaged file');
    // The conversations go back to where they were when the backup was made.
    expect(readFileSync(join(dir, 'runtime', 'sessions.json'), 'utf8')).toBe('{"ceo":"s1"}');
    // The backup itself is still there.
    expect(readdirSync(join(dir, 'backups'))).toContain('world-2026-11-14-0900.db');
  });

  it('works when the world file is missing altogether', () => {
    const dir = home();
    backup(dir, '2026-11-14-0900', 'good world', 60);
    const found = newestBackup(dir);
    if (!found) throw new Error('no backup found');
    restoreBackup(dir, found);
    expect(readFileSync(join(dir, 'world.db'), 'utf8')).toBe('good world');
  });
});

describe('the daemon’s exit codes the app acts on', () => {
  it('are the same ones the daemon uses', () => {
    expect(DAEMON_EXIT).toEqual(RUNTIME_EXIT);
  });
});
