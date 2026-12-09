import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryManifest, Trust } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';

/**
 * Library signatures: ed25519 over the manifest in a canonical form (sorted keys, no spaces),
 * without the signature itself. The manifest lists every file with its sha256, so one signature
 * covers the whole item.
 */

/** Offivelle Bots' own publisher key (official templates and packs). */
export const OFFICIAL_KEYS = ['hXJ0rpOeBrWEC5W4NVGswUP7TLrHpnLVZX6fC8DQpx4='];

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function signedBytes(manifest: LibraryManifest): Buffer {
  const { signature: _sig, ...rest } = manifest;
  return Buffer.from(canonical(rest), 'utf8');
}

export function publicKeyFromRaw(raw: string) {
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw, 'base64')]),
    format: 'der',
    type: 'spki',
  });
}

/** Sign a manifest with a private key (PEM). Returns the manifest with its signature. */
export function signManifest(manifest: LibraryManifest, privatePem: string): LibraryManifest {
  const key = createPrivateKey(privatePem);
  const raw = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length);
  const value = sign(null, signedBytes(manifest), key).toString('base64');
  return { ...manifest, signature: { alg: 'ed25519', key: raw.toString('base64'), value } };
}

const trustedFile = () => join(paths().runtime, 'library-trusted.json');

/** Publisher keys the owner chose to trust (besides Offivelle Bots' own). */
export function trustedKeys(): Array<{ key: string; name: string }> {
  try {
    return JSON.parse(readFileSync(trustedFile(), 'utf8')) as Array<{ key: string; name: string }>;
  } catch {
    return [];
  }
}

export function trustKey(key: string, name: string): void {
  publicKeyFromRaw(key); // throws if it isn't a key
  const list = trustedKeys().filter((k) => k.key !== key);
  mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
  writeFileSync(trustedFile(), JSON.stringify([...list, { key, name }], null, 1), { mode: 0o600 });
}

/**
 * Who vouches for this manifest. A signature that doesn't match is an error (the item was
 * changed after signing) — never "unsigned".
 */
export function checkSignature(manifest: LibraryManifest): { trust: Trust; why: string } {
  const sig = manifest.signature;
  if (!sig)
    return { trust: 'unsigned', why: 'Not signed — nobody vouches that this is what its author published.' };
  let ok = false;
  try {
    ok = verify(null, signedBytes(manifest), publicKeyFromRaw(sig.key), Buffer.from(sig.value, 'base64'));
  } catch {
    ok = false;
  }
  if (!ok)
    throw new Error('Its signature does not match: it was changed after it was signed. Do not install it.');
  if (OFFICIAL_KEYS.includes(sig.key)) return { trust: 'official', why: 'Signed by Offivelle Bots.' };
  const known = trustedKeys().find((k) => k.key === sig.key);
  if (known) return { trust: 'trusted', why: `Signed by ${known.name}, a publisher you trust.` };
  return {
    trust: 'unsigned',
    why: `Signed by a publisher you haven't chosen to trust (key ${sig.key.slice(0, 12)}…).`,
  };
}

/** The local publisher key (owner-only, never exported): `offivelle library keygen` makes it. */
export const publisherKeyFile = () => join(paths().runtime, 'publisher.key');

export function makePublisherKey(): { publicKey: string; file: string } {
  const file = publisherKeyFile();
  if (existsSync(file)) throw new Error(`a publisher key already exists at ${file}`);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
  writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  chmodSync(file, 0o600);
  const raw = publicKey
    .export({ format: 'der', type: 'spki' })
    .subarray(SPKI_PREFIX.length)
    .toString('base64');
  return { publicKey: raw, file };
}
