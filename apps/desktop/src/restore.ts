import { copyFileSync, existsSync, readdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Putting a backup in place of a damaged world file. The desktop app does this itself, because
 * the daemon cannot start while the file is unreadable (it stops with DAEMON_EXIT.worldUnreadable).
 * Backups are the daily copies the daemon keeps in <home>/backups (apps/daemon/src/backup.ts).
 */
export interface Backup {
  name: string;
  /** When it was made (ms). */
  at: number;
  bytes: number;
}

/** The daemon's exit codes the app acts on (packages/runtime DAEMON_EXIT). */
export const DAEMON_EXIT = { portBusy: 76, worldUnreadable: 77, alreadyRunning: 78, restart: 79 } as const;

/** The newest backup of the world in this home folder, or null when there is none. */
export function newestBackup(home: string): Backup | null {
  const dir = join(home, 'backups');
  if (!existsSync(dir)) return null;
  const all = readdirSync(dir)
    .filter((f) => /^world-.*\.db$/.test(f))
    .map((name) => {
      const st = statSync(join(dir, name));
      return { name, at: st.mtimeMs, bytes: st.size };
    })
    .filter((b) => b.bytes > 0)
    .sort((a, b) => b.at - a.at);
  return all[0] ?? null;
}

/**
 * Sets the damaged world file (and its journal files) aside and copies the backup into its place,
 * with the conversation ids saved at the same moment. Nothing is deleted: the damaged file stays
 * next to the new one as `world.db.damaged-<time>`. Returns where the damaged file went.
 */
export function restoreBackup(home: string, backup: Backup, now: number = Date.now()): string {
  const world = join(home, 'world.db');
  const aside = `${world}.damaged-${now}`;
  if (existsSync(world)) renameSync(world, aside);
  // A journal belonging to the damaged file must not be replayed into the restored one.
  for (const ext of ['-wal', '-shm']) {
    if (existsSync(world + ext)) renameSync(world + ext, aside + ext);
  }
  copyFileSync(join(home, 'backups', backup.name), world);
  const sessions = join(home, 'backups', backup.name.replace(/^world-(.*)\.db$/, 'sessions-$1.json'));
  if (existsSync(sessions)) copyFileSync(sessions, join(home, 'runtime', 'sessions.json'));
  return aside;
}
