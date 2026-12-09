import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * One daemon per company. The company's data file has exactly one writer (it numbers every
 * event); a second daemon on the same folder, on other ports, would number them too and the
 * record would tear. So a daemon first claims the folder (`runtime/daemon.json`: who, where), and
 * one that finds a live claim stops instead of starting.
 *
 * A claim only counts while its daemon answers: the process is alive AND the daemon at that
 * port says it is the one that wrote the claim. A leftover file from a crash, or a process id
 * that now belongs to some other program, never keeps the app from starting.
 */
export interface Claim {
  pid: number;
  /** The daemon's own port on this computer. */
  port: number;
  /** Made up at each start; the daemon repeats it in /v1/health. */
  id: string;
  startedAt: number;
}

export function readClaim(file: string): Claim | null {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) as Partial<Claim>;
    return typeof c.pid === 'number' && typeof c.port === 'number' && typeof c.id === 'string'
      ? { pid: c.pid, port: c.port, id: c.id, startedAt: typeof c.startedAt === 'number' ? c.startedAt : 0 }
      : null;
  } catch {
    return null;
  }
}

/** Whether a process with this id exists (also when it is someone else's and can't be signalled). */
export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The daemon that wrote this claim is still there and still says so. */
export async function stillRunning(other: Claim, host = '127.0.0.1', waitMs = 1500): Promise<boolean> {
  if (!alive(other.pid)) return false;
  try {
    const res = await fetch(`http://${host}:${other.port}/v1/health`, {
      signal: AbortSignal.timeout(waitMs),
    });
    const body = (await res.json()) as { instance?: unknown };
    return body.instance === other.id;
  } catch {
    return false;
  }
}

/**
 * Claim the company's folder for this daemon. `ok: false` names the daemon that already has it.
 * `release` gives the claim up (only if it is still ours).
 */
export async function claimWorld(
  file: string,
  mine: Omit<Claim, 'startedAt'>,
  running: (other: Claim) => Promise<boolean> = stillRunning,
): Promise<{ ok: true; release: () => void } | { ok: false; other: Claim }> {
  const other = readClaim(file);
  if (other && other.pid !== mine.pid && (await running(other))) return { ok: false, other };
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ ...mine, startedAt: Date.now() }), { mode: 0o600 });
  // Two starting in the same instant: whoever wrote last holds it; the other steps back.
  const now = readClaim(file);
  if (now && now.id !== mine.id && (await running(now))) return { ok: false, other: now };
  return {
    ok: true,
    release: () => {
      if (readClaim(file)?.id === mine.id) rmSync(file, { force: true });
    },
  };
}
