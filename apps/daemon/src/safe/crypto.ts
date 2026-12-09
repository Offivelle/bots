import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Sealing one saved secret (a password, a username): AES-256-GCM with a fresh 12-byte nonce. The
 * sealed text is bound to where it belongs (its login, its site, which field) as additional
 * authenticated data, so a sealed password copied into another login, or moved to another site
 * in the file, no longer opens. The same idea as n8n's Nod vault (Apache-2.0), written anew.
 */

const VERSION = 'offivelle-safe-v1';

export function binding(id: string, site: string, field: string): Buffer {
  return Buffer.from(`${VERSION}\u0000${id}\u0000${site}\u0000${field}`, 'utf8');
}

/** iv (12) + tag (16) + ciphertext, as base64. */
export function seal(key: Buffer, plain: string, aad: Buffer): string {
  if (key.length !== 32) throw new Error('the safe key must be 32 bytes');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function open(key: Buffer, sealed: string, aad: Buffer): string {
  const all = Buffer.from(sealed, 'base64');
  if (all.length < 28) throw new Error('not a sealed value');
  const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12));
  decipher.setAAD(aad);
  decipher.setAuthTag(all.subarray(12, 28));
  return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8');
}
