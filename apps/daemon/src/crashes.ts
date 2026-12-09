import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { appVersion, paths } from '@offivelle/runtime';
import { redact } from './diagnostics.ts';
import { note } from './notes.ts';

/**
 * Crash reports: asked once, off until the owner says yes.
 *
 * When the app runs into an error it could not handle (a screen that failed to draw, the
 * daemon stopped by an error), what happened is kept here on this computer. Nothing is sent
 * until the owner has answered the one question; "yes" sends the ones that were waiting and
 * every later one, "no" drops them and none is kept again.
 *
 * What a report holds: where it happened, the error's own words and the place in the program
 * (with tokens, keys, e-mail addresses, the home folder and account name taken out), the app's
 * version and the kind of computer. No messages, files, names or company data.
 */

export type CrashChoice = 'ask' | 'on' | 'off';

export interface Crash {
  at: number;
  /** `daemon`, or `screen:<which part>`. */
  where: string;
  /** The error and where in the program it was, already cleaned. */
  what: string;
  version: string;
  os: string;
}

interface Kept {
  choice: CrashChoice;
  waiting: Crash[];
}

/** While the question is open, at most this many are kept (the newest). */
const WAITING_MAX = 5;
const WHAT_MAX = 3000;

const file = () => join(paths().runtime, 'crash-reports.json');
const reportUrl = () => process.env.OFFIVELLE_REPORT_URL;

function load(): Kept {
  try {
    const k = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Kept>;
    return {
      choice: k.choice === 'on' || k.choice === 'off' ? k.choice : 'ask',
      waiting: Array.isArray(k.waiting) ? k.waiting.slice(-WAITING_MAX) : [],
    };
  } catch {
    return { choice: 'ask', waiting: [] };
  }
}

function save(k: Kept): void {
  mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
  writeFileSync(file(), JSON.stringify(k), { mode: 0o600 });
}

/** Whether this copy of the app has somewhere to send reports at all. */
export const canSendCrashes = (): boolean => !!reportUrl();

export function crashStatus(): { choice: CrashChoice; canSend: boolean; waiting: Crash[] } {
  const k = load();
  return { choice: k.choice, canSend: canSendCrashes(), waiting: k.waiting };
}

async function send(crash: Crash): Promise<boolean> {
  const url = reportUrl();
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        v: 1,
        kind: 'crash',
        message: `${crash.where}: ${crash.what.split('\n')[0] ?? 'crash'}`.slice(0, 400),
        // The same shape the report screen sends, so the service files it the same way.
        diagnostics: {
          app: { version: crash.version, platform: crash.os },
          at: new Date(crash.at).toISOString(),
        },
        pageErrors: crash.what,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    return res.ok;
  } catch (err) {
    note('crash report', err);
    return false;
  }
}

/**
 * Something crashed. Kept, sent or dropped according to the owner's answer; never throws (it
 * is called while things are already going wrong). Returns what was done with it.
 */
export function recordCrash(where: string, error: unknown, now = Date.now()): 'kept' | 'sending' | 'dropped' {
  try {
    const k = load();
    if (k.choice === 'off') return 'dropped';
    const raw = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const crash: Crash = {
      at: now,
      where: redact(where).slice(0, 80),
      what: redact(raw).slice(0, WHAT_MAX),
      version: appVersion(),
      os: process.platform,
    };
    if (k.choice === 'on') {
      void send(crash);
      return 'sending';
    }
    // The same crash again while the question is open is not news.
    const first = crash.what.split('\n')[0];
    if (!k.waiting.some((w) => w.where === crash.where && w.what.split('\n')[0] === first)) {
      k.waiting = [...k.waiting, crash].slice(-WAITING_MAX);
      save(k);
    }
    return 'kept';
  } catch {
    return 'dropped';
  }
}

/** The owner's answer. "on" sends what was waiting; either way nothing is left waiting. */
export async function chooseCrashReports(
  choice: 'on' | 'off',
): Promise<{ choice: CrashChoice; sent: number }> {
  const k = load();
  const waiting = k.waiting;
  save({ choice, waiting: [] });
  let sent = 0;
  if (choice === 'on') for (const crash of waiting) if (await send(crash)) sent += 1;
  return { choice, sent };
}
