import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cookieName, paths } from '@offivelle/runtime';
import { HttpError } from './company.ts';

/**
 * Phones and other browsers signed in as the owner (Settings → Phone). Each one has its own key
 * (a cookie, kept here only as a hash), so one can be signed out at once without touching the
 * others or the Mac.
 * - A phone signs in with the QR code in Settings → Phone: a one-time code, valid 10 minutes.
 * - A phone that signed in before this (with the Mac's main key) gets its own key on its next
 *   visit, until the owner uses "Sign out all other devices".
 * - A key not used for 30 days stops working.
 */

export type DeviceVia = 'wifi' | 'tailscale' | 'other';

export interface DeviceSession {
  id: string;
  /** From the browser, e.g. "iPhone · Safari". */
  name: string;
  via: DeviceVia;
  createdAt: number;
  lastSeenAt: number;
  /** It had signed in with the Mac's main key, before phones had their own keys. */
  legacy?: boolean;
}

interface Stored {
  sessions: Record<string, DeviceSession & { tokenHash: string }>;
  /** The one-time sign-in code in the QR code (its hash), and until when it works. */
  pairing?: { hash: string; until: number };
  /** "Sign out all other devices" was used: the Mac's main key no longer signs in a phone by itself. */
  mainKeyClosed?: boolean;
}

/** (Per world: two worlds on one computer share the browser's cookies for localhost.) */
export const DEVICE_COOKIE = cookieName('mw_device');
const PAIR_MS = 10 * 60_000;
const UNUSED_MS = 30 * 86_400_000;
/** At most this many signed-in phones and browsers; the longest unused goes first. */
const MAX = 30;

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** "iPhone · Safari", "Android · Chrome", "Mac · Firefox"… from the browser's user agent. */
export function deviceName(ua: string | undefined): string {
  const u = ua ?? '';
  const os = /iPhone/.test(u)
    ? 'iPhone'
    : /iPad/.test(u)
      ? 'iPad'
      : /Android/.test(u)
        ? 'Android'
        : /Macintosh|Mac OS X/.test(u)
          ? 'Mac'
          : /Windows/.test(u)
            ? 'Windows'
            : /Linux/.test(u)
              ? 'Linux'
              : 'Browser';
  const browser = /Edg\//.test(u)
    ? 'Edge'
    : /OPR\/|Opera/.test(u)
      ? 'Opera'
      : /Firefox\/|FxiOS/.test(u)
        ? 'Firefox'
        : /CriOS|Chrome\//.test(u)
          ? 'Chrome'
          : /Safari\//.test(u)
            ? 'Safari'
            : '';
  return browser ? `${os} · ${browser}` : os;
}

/** How a request reached this Mac, from the name it was sent to. */
export function viaOf(host: string | undefined): DeviceVia {
  const h = (host ?? '').replace(/:\d+$/, '').toLowerCase();
  if (h.endsWith('.ts.net')) return 'tailscale';
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  // Tailscale gives each device an address in 100.64.0.0/10.
  if (ip && Number(ip[1]) === 100 && Number(ip[2]) >= 64 && Number(ip[2]) <= 127) return 'tailscale';
  if (ip || h.endsWith('.local') || h.startsWith('[')) return 'wifi';
  return 'other';
}

export function deviceCookieHeader(token: string): string {
  return `${DEVICE_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
}

export class Devices {
  private data: Stored;
  /** The current sign-in code itself: only in memory (after a restart a new one is made). */
  private code?: string;
  private savedAt = 0;

  constructor() {
    this.data = this.load();
  }

  private file = () => join(paths().runtime, 'devices.json');

  private load(): Stored {
    try {
      const raw = JSON.parse(readFileSync(this.file(), 'utf8')) as Partial<Stored>;
      return { ...raw, sessions: raw.sessions ?? {} };
    } catch {
      return { sessions: {} };
    }
  }

  private save() {
    mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
    writeFileSync(this.file(), JSON.stringify(this.data), { mode: 0o600 });
    chmodSync(this.file(), 0o600);
    this.savedAt = Date.now();
  }

  /** The code for the QR code: the same one while it is valid and unused. */
  pairingCode(): string {
    const p = this.data.pairing;
    if (this.code && p && p.until > Date.now() && sameHash(p.hash, hash(this.code))) return this.code;
    this.code = randomBytes(18).toString('base64url');
    this.data.pairing = { hash: hash(this.code), until: Date.now() + PAIR_MS };
    this.save();
    return this.code;
  }

  /** A phone opened the QR code: it gets its own key, and the code is used up. */
  pair(code: string, ua: string | undefined, via: DeviceVia): { token: string; device: DeviceSession } {
    const p = this.data.pairing;
    if (!code || !p || !sameHash(p.hash, hash(code)))
      throw new HttpError(401, 'This sign-in code doesn’t work (it was used already, or it is wrong).');
    if (p.until < Date.now()) throw new HttpError(410, 'This sign-in code has expired.');
    this.data.pairing = undefined;
    this.code = undefined;
    return this.signIn(ua, via);
  }

  /** A new key for one phone or browser. */
  signIn(ua: string | undefined, via: DeviceVia, legacy = false): { token: string; device: DeviceSession } {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const device: DeviceSession = {
      id: `d-${randomBytes(4).toString('hex')}`,
      name: deviceName(ua),
      via,
      createdAt: now,
      lastSeenAt: now,
      ...(legacy ? { legacy: true } : {}),
    };
    this.data.sessions[device.id] = { ...device, tokenHash: hash(token) };
    const all = Object.values(this.data.sessions).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    for (const old of all.slice(MAX)) delete this.data.sessions[old.id];
    this.save();
    return { token, device };
  }

  /** Whose key this is (and it was just used); undefined when signed out, unknown or unused for 30 days. */
  byToken(token: string | undefined): DeviceSession | undefined {
    if (!token) return undefined;
    const h = hash(token);
    const now = Date.now();
    for (const s of Object.values(this.data.sessions)) {
      if (!sameHash(s.tokenHash, h)) continue;
      if (now - s.lastSeenAt > UNUSED_MS) {
        delete this.data.sessions[s.id];
        this.save();
        return undefined;
      }
      s.lastSeenAt = now;
      // "Last seen" is written at most once a minute.
      if (now - this.savedAt > 60_000) this.save();
      const { tokenHash: _hash, ...device } = s;
      return device;
    }
    return undefined;
  }

  /** Signed-in phones and browsers, most recently seen first. */
  list(): DeviceSession[] {
    const now = Date.now();
    return Object.values(this.data.sessions)
      .filter((s) => now - s.lastSeenAt <= UNUSED_MS)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .map(({ tokenHash: _hash, ...device }) => device);
  }

  get(id: string): DeviceSession | undefined {
    return this.list().find((d) => d.id === id);
  }

  /** Its key stops working at once. */
  signOut(id: string): boolean {
    if (!this.data.sessions[id]) return false;
    delete this.data.sessions[id];
    this.save();
    return true;
  }

  /**
   * Every other phone and browser is signed out (all of them when asked from the Mac), and a phone
   * still holding the Mac's main key can't sign itself in any more. Returns the ids signed out.
   */
  signOutAll(except?: string): string[] {
    const gone = Object.keys(this.data.sessions).filter((id) => id !== except);
    for (const id of gone) delete this.data.sessions[id];
    this.data.mainKeyClosed = true;
    this.data.pairing = undefined;
    this.code = undefined;
    this.save();
    return gone;
  }

  /** A phone holding the Mac's main key must sign in again with a QR code. */
  get mainKeyClosed(): boolean {
    return !!this.data.mainKeyClosed;
  }
}
