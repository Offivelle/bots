import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * How much of the ChatGPT plan is used, for the plan meter.
 *
 * Codex does not print this (`codex exec --json` only counts tokens), but it writes it into its
 * own record of each conversation: `<codex home>/sessions/<year>/<month>/<day>/rollout-…-<id>.jsonl`
 * has `token_count` lines with `rate_limits` (percent of each window used, when it resets, the
 * plan). After one of our own runs we read that one figure from that run's record. Only that:
 * not the conversation, and never Codex's sign-in file.
 */

export interface CodexLimits {
  /** Use of each plan window: `five_hour`, `seven_day`, or `<n>_day`; utilization 0–1, resetsAt in seconds. */
  windows: Record<string, { utilization: number; resetsAt?: number }>;
  /** "free", "plus", "pro"… as Codex names it. */
  plan?: string;
  /** Set when a limit was hit. */
  reached?: string;
}

/** The end of a file is enough: the newest figures are the last ones written. */
const TAIL_BYTES = 256 * 1024;

/** What a plan window is called, from its length. */
export function windowName(minutes: number): string {
  if (minutes === 300) return 'five_hour';
  if (minutes === 10_080) return 'seven_day';
  if (minutes % 1440 === 0) return `${minutes / 1440}_day`;
  return minutes % 60 === 0 ? `${minutes / 60}_hour` : `${minutes}_minute`;
}

/** The newest plan figures in the text of a conversation record, or null when it holds none. */
export function limitsIn(text: string): CodexLimits | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i] as string;
    if (!line.includes('"rate_limits"')) continue;
    let limits: unknown;
    try {
      const row = JSON.parse(line) as { payload?: { type?: string; rate_limits?: unknown } };
      if (row.payload?.type !== 'token_count') continue;
      limits = row.payload.rate_limits;
    } catch {
      continue; // the first line of a tail may be cut in the middle
    }
    if (!limits || typeof limits !== 'object') continue;
    const l = limits as Record<string, unknown>;
    const windows: CodexLimits['windows'] = {};
    for (const key of ['primary', 'secondary']) {
      const w = l[key] as { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown } | null;
      if (!w || typeof w.used_percent !== 'number' || typeof w.window_minutes !== 'number') continue;
      windows[windowName(w.window_minutes)] = {
        utilization: Math.min(1, Math.max(0, w.used_percent / 100)),
        ...(typeof w.resets_at === 'number' ? { resetsAt: w.resets_at } : {}),
      };
    }
    if (Object.keys(windows).length === 0) continue;
    return {
      windows,
      ...(typeof l.plan_type === 'string' ? { plan: l.plan_type } : {}),
      ...(typeof l.rate_limit_reached_type === 'string' ? { reached: l.rate_limit_reached_type } : {}),
    };
  }
  return null;
}

/** The record Codex kept of conversation `threadId`: looked for among the newest days only. */
export function rolloutOf(codexHome: string, threadId: string): string | null {
  if (!/^[\w-]{8,}$/.test(threadId)) return null;
  const root = join(codexHome, 'sessions');
  const newest = (dir: string, n: number): string[] => {
    try {
      return readdirSync(dir)
        .filter((d) => /^\d+$/.test(d))
        .sort()
        .slice(-n)
        .reverse();
    } catch {
      return [];
    }
  };
  // A conversation continued today may have been started on an earlier day.
  for (const year of newest(root, 2)) {
    for (const month of newest(join(root, year), 2)) {
      for (const day of newest(join(root, year, month), 4)) {
        const dir = join(root, year, month, day);
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch {
          continue;
        }
        const name = names.find((f) => f.startsWith('rollout-') && f.endsWith(`-${threadId}.jsonl`));
        if (name) return join(dir, name);
      }
    }
  }
  return null;
}

/** The plan figures Codex recorded for one of our conversations, or null (never throws). */
export function codexLimits(codexHome: string, threadId: string): CodexLimits | null {
  try {
    const file = rolloutOf(codexHome, threadId);
    if (!file) return null;
    const size = statSync(file).size;
    const start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    const fd = openSync(file, 'r');
    try {
      readSync(fd, buffer, 0, buffer.length, start);
    } finally {
      closeSync(fd);
    }
    return limitsIn(buffer.toString('utf8'));
  } catch {
    return null;
  }
}
