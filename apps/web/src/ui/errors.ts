/**
 * The last errors this window saw: uncaught ones, rejected promises nobody handled, and screens
 * that failed to draw. Kept in memory only, for "Copy details" and problem reports.
 */
export interface SeenError {
  at: number;
  /** Where it came from: `window`, `promise`, or `screen:<name>`. */
  where: string;
  message: string;
  stack?: string;
}

const MAX = 20;
const seen: SeenError[] = [];

/** Sign-in tokens and keys never go into copied details. */
export function hideSecrets(text: string): string {
  return text
    .replace(/([?&](?:token|key)=)[^\s&#"')]+/gi, '$1[hidden]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1[hidden]');
}

export function noteError(where: string, err: unknown, extra?: string): void {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err));
  const stack = [e.stack, extra].filter(Boolean).join('\n');
  seen.push({
    at: Date.now(),
    where,
    message: hideSecrets(e.message || String(err)).slice(0, 500),
    ...(stack ? { stack: hideSecrets(stack).slice(0, 4000) } : {}),
  });
  if (seen.length > MAX) seen.splice(0, seen.length - MAX);
}

export function recentErrors(): readonly SeenError[] {
  return seen;
}

/** For tests. */
export function clearErrors(): void {
  seen.length = 0;
}

let watching = false;
/** Start remembering what goes wrong in this window. */
export function startErrorWatch(): void {
  if (watching) return;
  watching = true;
  window.addEventListener('error', (ev) => noteError('window', ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => noteError('promise', ev.reason));
}

/** What "Copy details" puts on the clipboard: enough to find the bug, nothing private. */
export function errorDetails(now: number = Date.now()): string {
  const lines = [
    `page: ${window.location.pathname}`,
    `browser: ${navigator.userAgent}`,
    `language: ${document.documentElement.lang || navigator.language}`,
    `window: ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`,
    '',
  ];
  for (const e of seen) {
    const ago = Math.max(0, Math.round((now - e.at) / 1000));
    lines.push(`[${e.where}] ${ago}s ago: ${e.message}`);
    if (e.stack) lines.push(e.stack, '');
  }
  if (!seen.length) lines.push('(no errors recorded)');
  return lines.join('\n');
}
