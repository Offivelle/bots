import { readSecret, removeSecret, writeSecret } from './connectors/store.ts';

/**
 * The owner's API keys for the brains (opt-in, billed per use by Anthropic / OpenAI). Kept in
 * the owner-only key store, never sent back to the browser, never in events, logs or personas,
 * and handed to a run only through its CLI's own mechanism (Claude: a key helper; Codex: an
 * environment variable its shell commands never see).
 */

export type KeyProvider = 'anthropic' | 'openai';
const STORE = 'brain_keys';

const FORMAT: Record<KeyProvider, RegExp> = {
  anthropic: /^sk-ant-api\d{2}-[A-Za-z0-9_-]{20,}$/,
  openai: /^sk-(proj-|svcacct-)?[A-Za-z0-9_-]{20,}$/,
};

type Keys = Partial<Record<KeyProvider, string>>;

export function brainKey(provider: KeyProvider): string | undefined {
  return readSecret<Keys>(STORE)?.[provider];
}

/** What the owner sees: whether a key is set, and its last four characters. */
export function brainKeyStatus(): Record<KeyProvider, { set: boolean; hint?: string }> {
  const keys = readSecret<Keys>(STORE) ?? {};
  const one = (k?: string) => (k ? { set: true, hint: `…${k.slice(-4)}` } : { set: false });
  return { anthropic: one(keys.anthropic), openai: one(keys.openai) };
}

export function setBrainKey(provider: KeyProvider, key: string): void {
  const k = key.trim();
  if (!FORMAT[provider].test(k)) {
    throw new Error(
      provider === 'anthropic'
        ? 'That is not an Anthropic API key (it starts with sk-ant-api…; create one at console.anthropic.com).'
        : 'That is not an OpenAI API key (it starts with sk-…; create one at platform.openai.com).',
    );
  }
  writeSecret(STORE, { ...(readSecret<Keys>(STORE) ?? {}), [provider]: k });
}

export function removeBrainKey(provider: KeyProvider): void {
  const keys = { ...(readSecret<Keys>(STORE) ?? {}) };
  delete keys[provider];
  if (Object.keys(keys).length) writeSecret(STORE, keys);
  else removeSecret(STORE);
}
