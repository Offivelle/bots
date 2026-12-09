import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPendingRestore, listBackups, requestRestore } from './backup.ts';

let home: string;
const before = process.env.OFFIVELLE_HOME;
const put = (rel: string, text: string) => {
  mkdirSync(join(home, rel, '..'), { recursive: true });
  writeFileSync(join(home, rel), text);
};
const read = (rel: string) => readFileSync(join(home, rel), 'utf8');

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mw-backup-'));
  process.env.OFFIVELLE_HOME = home;
  put('world.db', 'today');
  put('world.db-wal', 'journal of today');
  put('runtime/sessions.json', '{"ceo":"today"}');
  put('backups/world-2026-11-10-0900.db', 'last week');
  put('backups/sessions-2026-11-10-0900.json', '{"ceo":"last week"}');
});
afterEach(() => {
  if (before === undefined) delete process.env.OFFIVELLE_HOME;
  else process.env.OFFIVELLE_HOME = before;
  rmSync(home, { recursive: true, force: true });
});

describe('going back to a backup', () => {
  it('does nothing at start when nothing was asked for', () => {
    expect(applyPendingRestore()).toBeNull();
    expect(read('world.db')).toBe('today');
  });

  it('swaps the data at the next start, and keeps how it was as a backup of its own', () => {
    expect(requestRestore('world-2026-11-10-0900.db').name).toBe('world-2026-11-10-0900.db');
    // Asked for, not done yet: the file in use is untouched.
    expect(read('world.db')).toBe('today');
    expect(applyPendingRestore(new Date(2026, 10, 15, 17, 30, 5))).toBe('world-2026-11-10-0900.db');
    expect(read('world.db')).toBe('last week');
    expect(read('runtime/sessions.json')).toBe('{"ceo":"last week"}');
    // Today's journal is not replayed into last week's data.
    expect(existsSync(join(home, 'world.db-wal'))).toBe(false);
    // How it was is in the list, so going back can be taken back; the chosen backup is still there.
    expect(read('backups/world-before-restore-2026-11-15-173005.db')).toBe('today');
    expect(
      listBackups()
        .map((b) => b.name)
        .sort(),
    ).toEqual(['world-2026-11-10-0900.db', 'world-before-restore-2026-11-15-173005.db']);
    // Done once: the next start changes nothing.
    expect(applyPendingRestore()).toBeNull();
    expect(read('world.db')).toBe('last week');
  });

  it('only goes back to a real backup in the backups folder', () => {
    expect(() => requestRestore('world-nope.db')).toThrow('no longer there');
    expect(() => requestRestore('../world.db')).toThrow();
    expect(() => requestRestore('../runtime/sessions.json')).toThrow();
    put('backups/world-empty.db', '');
    expect(() => requestRestore('world-empty.db')).toThrow();
    expect(existsSync(join(home, 'runtime', 'restore.json'))).toBe(false);
  });

  it('never blocks a start: a request that can’t be carried out is dropped and the data left alone', () => {
    for (const mark of ['{"name":"../../etc/passwd"}', '{"name":"world-gone.db"}', 'not json', '{}']) {
      put('runtime/restore.json', mark);
      expect(applyPendingRestore(), mark).toBeNull();
      expect(read('world.db')).toBe('today');
      expect(existsSync(join(home, 'runtime', 'restore.json'))).toBe(false);
    }
    expect(readdirSync(join(home, 'backups')).some((f) => f.includes('before-restore'))).toBe(false);
  });
});
