import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { paths } from '@offivelle/runtime';
import type { EventLog } from './event-log.ts';

const KEEP = 14;
const DAY_MS = 24 * 60 * 60_000;

export function backupDir(): string {
  return join(paths().home, 'backups');
}

/** Backups, newest first. */
export function listBackups(): Array<{ name: string; bytes: number; at: number }> {
  const dir = backupDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^world-.*\.db$/.test(f))
    .map((name) => {
      const st = statSync(join(dir, name));
      return { name, bytes: st.size, at: st.mtimeMs };
    })
    .sort((a, b) => b.at - a.at);
}

/**
 * Copy the world (every event, so the whole history replays) and the agents' conversation
 * ids into ~/.offivelle/backups, keeping the newest 14. The vault has its own git history.
 */
export async function backupNow(log: EventLog): Promise<{ path: string; bytes: number }> {
  const dir = backupDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const path = join(dir, `world-${stamp}.db`);
  await log.backup(path);
  chmodSync(path, 0o600); // the full history, chats included: owner only
  const sessions = join(paths().runtime, 'sessions.json');
  if (existsSync(sessions)) copyFileSync(sessions, join(dir, `sessions-${stamp}.json`));
  for (const old of listBackups().slice(KEEP)) {
    rmSync(join(dir, old.name), { force: true });
    rmSync(join(dir, old.name.replace(/^world-(.*)\.db$/, 'sessions-$1.json')), { force: true });
  }
  return { path, bytes: statSync(path).size };
}

const restoreMark = () => join(paths().runtime, 'restore.json');
const stampOf = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
};

/**
 * The owner chose to go back to a backup. The data file can't be swapped while it is open, so
 * the choice is written down and carried out at the next start (applyPendingRestore). Only a
 * backup that is really in the backups folder can be named.
 */
export function requestRestore(name: string): { name: string; at: number } {
  const backup = listBackups().find((b) => b.name === name && b.bytes > 0);
  if (!backup) throw new Error('That backup is no longer there.');
  mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
  writeFileSync(restoreMark(), JSON.stringify({ name: backup.name }), { mode: 0o600 });
  return { name: backup.name, at: backup.at };
}

/**
 * At start, before the data file is opened: carry out a restore the owner asked for. The state
 * of just before is kept as a backup of its own (so going back can itself be taken back), then
 * the chosen backup takes the data file's place, with the conversation ids saved beside it.
 * Returns the backup that was restored, or null when none was asked for.
 */
export function applyPendingRestore(now: Date = new Date()): string | null {
  const mark = restoreMark();
  if (!existsSync(mark)) return null;
  let name: string | undefined;
  try {
    name = (JSON.parse(readFileSync(mark, 'utf8')) as { name?: string }).name;
  } catch {
    name = undefined;
  }
  // Whatever happens, the request is used up: a restore that can't be done must not block every start.
  rmSync(mark, { force: true });
  const dir = backupDir();
  if (!name || !/^world-[\w.-]+\.db$/.test(name) || !existsSync(join(dir, name))) return null;
  const world = paths().db;
  if (existsSync(world)) {
    const before = join(dir, `world-before-restore-${stampOf(now)}.db`);
    renameSync(world, before);
    chmodSync(before, 0o600);
  }
  // The journal of the file that was set aside must not be replayed into the restored one.
  for (const ext of ['-wal', '-shm']) rmSync(world + ext, { force: true });
  copyFileSync(join(dir, name), world);
  chmodSync(world, 0o600);
  const sessions = join(dir, name.replace(/^world-(.*)\.db$/, 'sessions-$1.json'));
  if (existsSync(sessions)) copyFileSync(sessions, join(paths().runtime, 'sessions.json'));
  return name;
}

/** A backup when the daemon starts (if the last one is a day old) and then once a day. */
export function scheduleBackups(log: EventLog): NodeJS.Timeout {
  const check = () => {
    const newest = listBackups()[0];
    if (!newest || Date.now() - newest.at > DAY_MS) {
      backupNow(log).catch((err: Error) => console.warn(`[daemon] backup failed: ${err.message}`));
    }
  };
  setTimeout(check, 30_000).unref?.();
  const timer = setInterval(check, 60 * 60_000);
  timer.unref?.();
  return timer;
}
