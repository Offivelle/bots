/**
 * Best-effort secret scrubbing for anything that leaves the hook payload and lands in the
 * event log or on screen. Agents' raw transcripts stay where the CLI put them; we only
 * keep short, redacted summaries.
 */

const PATTERNS: Array<[RegExp, string]> = [
  [/sk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted]'],
  [/sk-[A-Za-z0-9_-]{16,}/g, '[redacted]'],
  [/gh[pousr]_[A-Za-z0-9]{20,}/g, '[redacted]'],
  [/github_pat_[A-Za-z0-9_]{20,}/g, '[redacted]'],
  [/xox[abprs]-[A-Za-z0-9-]{10,}/g, '[redacted]'],
  [/AKIA[0-9A-Z]{16}/g, '[redacted]'],
  [/AIza[0-9A-Za-z_-]{30,}/g, '[redacted]'],
  [/(bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[redacted]'],
  [/((?:password|passwd|secret|token|api[_-]?key)\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1[redacted]'],
  [/(\/\/[^/\s:@]+:)[^@\s]+@/g, '$1[redacted]@'],
];

export function redact(input: string, extraSecrets: readonly string[] = []): string {
  let out = input;
  for (const secret of extraSecrets) {
    if (secret.length >= 8) out = out.split(secret).join('[redacted]');
  }
  for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
  return out;
}

export function truncate(input: string, max: number): string {
  const oneLine = input.replace(/\s+/g, ' ').trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1)}…`;
}

export function clean(input: string, max: number, extraSecrets: readonly string[] = []): string {
  return truncate(redact(input, extraSecrets), max);
}
