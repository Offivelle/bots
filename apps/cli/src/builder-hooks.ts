import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INGEST_PATH, ingestHook, WATCHED_HOOK_EVENTS } from '@offivelle/runtime';

interface HookEntry {
  type: string;
  url?: string;
  [key: string]: unknown;
}
interface HookGroup {
  matcher?: string;
  hooks: HookEntry[];
}
interface Settings {
  hooks?: Record<string, HookGroup[]>;
  [key: string]: unknown;
}

const isOurs = (h: HookEntry) => typeof h.url === 'string' && h.url.includes(INGEST_PATH);

/**
 * Writes the Builder hooks into `.claude/settings.local.json` (gitignored), keeping any other
 * settings and hooks already there. The ingest token is written literally into this local
 * file so no environment setup is needed; it can only append Builder events.
 */
export function installBuilderHooks(repoRoot: string, ingestToken: string): string {
  const dir = join(repoRoot, '.claude');
  const file = join(dir, 'settings.local.json');
  mkdirSync(dir, { recursive: true });
  const settings: Settings = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Settings) : {};
  const hooks: Record<string, HookGroup[]> = settings.hooks ?? {};

  for (const event of WATCHED_HOOK_EVENTS) {
    const groups = (hooks[event] ?? [])
      .map((g) => ({ ...g, hooks: g.hooks.filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length > 0);
    groups.push({ hooks: [ingestHook(ingestToken, 'builder')] });
    hooks[event] = groups;
  }

  settings.hooks = hooks;
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  return file;
}

export function removeBuilderHooks(repoRoot: string): boolean {
  const file = join(repoRoot, '.claude', 'settings.local.json');
  if (!existsSync(file)) return false;
  const settings = JSON.parse(readFileSync(file, 'utf8')) as Settings;
  if (!settings.hooks) return false;
  for (const [event, groups] of Object.entries(settings.hooks)) {
    const kept = groups
      .map((g) => ({ ...g, hooks: g.hooks.filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length > 0);
    if (kept.length > 0) settings.hooks[event] = kept;
    else delete settings.hooks[event];
  }
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  return true;
}

export function builderHooksInstalled(repoRoot: string): boolean {
  const file = join(repoRoot, '.claude', 'settings.local.json');
  if (!existsSync(file)) return false;
  const settings = JSON.parse(readFileSync(file, 'utf8')) as Settings;
  return Object.values(settings.hooks ?? {}).some((groups) => groups.some((g) => g.hooks.some(isOurs)));
}
