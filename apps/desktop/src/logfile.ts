import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

/** The log starts again past this size; the one before is kept beside it as `<name>.1`. */
export const LOG_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Sign-in secrets never reach the log: the token in a world link (`?token=…`), keys in a query
 * and bearer headers. Whoever holds the admin token runs the company, and people send logs to
 * get help.
 */
export function redact(line: string): string {
  return line
    .replace(/([?&](?:token|key)=)[^\s&#"']+/gi, '$1[hidden]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1[hidden]');
}

const tightened = new Set<string>();

/** One line into the log: redacted, readable by the owner only, and never growing without end. */
export function appendLog(file: string, line: string, now: Date = new Date()): void {
  mkdirSync(dirname(file), { recursive: true });
  try {
    if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.1`);
  } catch {
    // no log yet
  }
  appendFileSync(file, `${now.toISOString()} ${redact(line)}\n`, { mode: 0o600 });
  if (!tightened.has(file)) {
    tightened.add(file);
    try {
      chmodSync(file, 0o600); // a log made by an earlier version was readable by everyone
    } catch {
      // not ours to change: the line is written all the same
    }
  }
}
