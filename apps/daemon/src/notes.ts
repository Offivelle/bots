/**
 * Things that went wrong inside the daemon and were handled quietly (a note that couldn't be
 * written, a message that couldn't be sent). They used to vanish; now each is logged once and the
 * last ones are kept for a problem report.
 */
export interface Note {
  at: number;
  area: string;
  message: string;
}

const MAX = 60;
const kept: Note[] = [];

export function note(area: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  kept.push({ at: Date.now(), area, message });
  if (kept.length > MAX) kept.splice(0, kept.length - MAX);
  console.warn(`[daemon] ${area}: ${message}`);
}

export function recentNotes(): Note[] {
  return [...kept];
}

/** For tests. */
export function clearNotes(): void {
  kept.length = 0;
}
