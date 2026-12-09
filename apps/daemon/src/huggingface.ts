import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from '@offivelle/runtime';

/**
 * The owner's Hugging Face access token (for free GPU time on Hugging Face Spaces). Stored
 * owner-only in ~/.offivelle/runtime, never sent back to the browser, never logged, and only
 * ever sent to huggingface.co / *.hf.space.
 */
const file = () => join(paths().runtime, 'huggingface.json');

export function hfToken(): `hf_${string}` | undefined {
  try {
    const t = (JSON.parse(readFileSync(file(), 'utf8')) as { token?: string }).token;
    return t?.startsWith('hf_') ? (t as `hf_${string}`) : undefined;
  } catch {
    return undefined;
  }
}

export function hfAccount(): { connected: boolean; name?: string } {
  try {
    const d = JSON.parse(readFileSync(file(), 'utf8')) as { token?: string; name?: string };
    return d.token ? { connected: true, ...(d.name ? { name: d.name } : {}) } : { connected: false };
  } catch {
    return { connected: false };
  }
}

/** Check the token with Hugging Face, then keep it. Returns the account name. */
export async function connectHf(token: string): Promise<{ name: string }> {
  const t = token.trim();
  if (!/^hf_[A-Za-z0-9]{20,}$/.test(t))
    throw new Error('That does not look like a Hugging Face token (it starts with hf_)');
  const res = await fetch('https://huggingface.co/api/whoami-v2', {
    headers: { authorization: `Bearer ${t}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok)
    throw new Error(
      res.status === 401 ? 'Hugging Face did not accept that token' : `Hugging Face said ${res.status}`,
    );
  const who = (await res.json()) as { name?: string };
  mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
  writeFileSync(file(), `${JSON.stringify({ token: t, name: who.name ?? '' })}\n`, { mode: 0o600 });
  chmodSync(file(), 0o600);
  return { name: who.name ?? '' };
}

export function disconnectHf(): void {
  if (existsSync(file())) rmSync(file());
}
