import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from '@offivelle/runtime';

/**
 * Connector secrets (passwords, keys, sign-in tokens): one owner-only file per connection in
 * ~/.offivelle/runtime/connectors. They are never sent to the browser, never logged, never put
 * in the event log, and never given to agents — the daemon uses them on the agents' behalf.
 */
const dir = () => join(paths().runtime, 'connectors');
const file = (id: string) => join(dir(), `${id.replace(/[^a-z0-9_]/g, '')}.json`);

export function readSecret<T extends object>(id: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file(id), 'utf8')) as T;
  } catch {
    return undefined;
  }
}

export function writeSecret(id: string, data: object): void {
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  chmodSync(dir(), 0o700);
  writeFileSync(file(id), `${JSON.stringify(data)}\n`, { mode: 0o600 });
  chmodSync(file(id), 0o600);
}

/** Merge into what's stored (e.g. new sign-in tokens after a refresh). */
export function patchSecret<T extends object>(id: string, patch: Partial<T>): T {
  const next = { ...(readSecret<T>(id) ?? {}), ...patch } as T;
  writeSecret(id, next);
  return next;
}

export function removeSecret(id: string): void {
  if (existsSync(file(id))) rmSync(file(id));
}
