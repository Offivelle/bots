import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The key of the saved-logins safe, kept by the operating system's own safe through Electron's
 * safeStorage (macOS Keychain, Windows DPAPI, the Linux secret service): on disk only encrypted
 * by it. Handed to the daemon as a message when it asks. Where the system has no such safe (a
 * Linux without a keyring), an owner-only file is used and the daemon is told it is weaker.
 */

interface SafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export function safeKey(userData: string, storage: SafeStorage): { key: string; weak: boolean } {
  const sealed = join(userData, 'safe-key.bin');
  const plain = join(userData, 'safe-key.txt');
  mkdirSync(dirname(sealed), { recursive: true });
  if (storage.isEncryptionAvailable()) {
    if (existsSync(sealed)) return { key: storage.decryptString(readFileSync(sealed)), weak: false };
    // Moving from a computer that had no system safe before: keep the same key.
    const key = existsSync(plain) ? readFileSync(plain, 'utf8').trim() : randomBytes(32).toString('base64');
    writeFileSync(sealed, storage.encryptString(key), { mode: 0o600 });
    return { key, weak: false };
  }
  if (!existsSync(plain)) writeFileSync(plain, randomBytes(32).toString('base64'), { mode: 0o600 });
  chmodSync(plain, 0o600);
  return { key: readFileSync(plain, 'utf8').trim(), weak: true };
}
