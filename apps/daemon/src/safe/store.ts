import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from '@offivelle/runtime';
import { binding, open, seal } from './crypto.ts';

/**
 * The safe: website logins the owner saves so bots can sign in without ever seeing them.
 *
 * - Each password and username is sealed on its own (crypto.ts). The file (runtime/safe.json)
 *   holds only sealed values; the site, a label and who may use each login are plain.
 * - The key that opens them is not on disk next to them. In the desktop app it is kept by the
 *   operating system's own safe (Keychain, Windows' DPAPI, the Linux secret service) and handed
 *   to this process as a message when it starts, never as a setting a bot could read. Without
 *   the desktop app (from source, on a server) a key file next to the data is used, and the
 *   screen says that this is weaker.
 * - Values leave this module only to be typed into a page by the daemon itself (signin.ts), and
 *   as the list of values every output is cleaned of.
 */

export interface SavedLogin {
  id: string;
  /** https://example.com — the only site it is typed into (www. counts as the same). */
  site: string;
  label: string;
  username: string;
  password: string;
  /** Bot ids that may use it ("all" for everyone with a computer). */
  agents: string[] | 'all';
  /** Bots the owner said "always" for: they sign in without asking each time. */
  trusted?: string[];
  createdAt: number;
  usedAt?: number;
}

/** What the screen and the bots may know about a login: never its values. */
export interface LoginInfo {
  id: string;
  site: string;
  label: string;
  /** The first letters of the username, to tell two logins apart. */
  usernameHint: string;
  agents: string[] | 'all';
  trusted: string[];
  createdAt: number;
  usedAt?: number;
}

interface FileShape {
  v: 1;
  logins: Array<Omit<SavedLogin, 'username' | 'password'> & { username: string; password: string }>;
}

/** https://www.Example.com/login → https://example.com (lower case, no www., no path). */
export function siteOf(url: string): string {
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`);
  } catch {
    throw new Error('That is not a web address.');
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)))
    throw new Error('Saved logins are only typed into https:// pages.');
  return `${u.protocol}//${u.hostname.toLowerCase().replace(/^www\./, '')}${u.port ? `:${u.port}` : ''}`;
}

const hint = (username: string) => {
  const [name, domain] = username.split('@');
  const head = (name ?? '').slice(0, 2);
  return domain ? `${head}…@${domain}` : `${head}…`;
};

export class Safe {
  private key: Buffer | null = null;
  /** Whether the key is a file next to the data (no desktop app): still sealed, but weaker. */
  weak = false;

  constructor(private readonly file = join(paths().runtime, 'safe.json')) {}

  /** The key arrives from the desktop app, or (without it) from a key file. */
  unlock(key: Buffer, weak = false): void {
    if (key.length !== 32) throw new Error('the safe key must be 32 bytes');
    this.key = key;
    this.weak = weak;
  }

  /** Without the desktop app: an owner-only key file, made once. */
  unlockWithFile(keyFile = join(paths().runtime, 'safe-key')): void {
    if (!existsSync(keyFile)) {
      mkdirSync(join(keyFile, '..'), { recursive: true, mode: 0o700 });
      writeFileSync(keyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    }
    chmodSync(keyFile, 0o600);
    this.unlock(Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64'), true);
  }

  get locked(): boolean {
    return this.key === null;
  }

  private read(): FileShape {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as FileShape;
      return data?.v === 1 && Array.isArray(data.logins) ? data : { v: 1, logins: [] };
    } catch {
      return { v: 1, logins: [] };
    }
  }

  private write(data: FileShape): void {
    mkdirSync(join(this.file, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }

  private need(): Buffer {
    if (!this.key) throw new Error('The safe is locked: open Offivelle Bots on this computer.');
    return this.key;
  }

  list(): LoginInfo[] {
    const key = this.key;
    return this.read().logins.map((l) => {
      let username = '';
      if (key) {
        try {
          username = open(key, l.username, binding(l.id, l.site, 'username'));
        } catch {
          username = '';
        }
      }
      return {
        id: l.id,
        site: l.site,
        label: l.label,
        usernameHint: username ? hint(username) : '',
        agents: l.agents,
        trusted: l.trusted ?? [],
        createdAt: l.createdAt,
        ...(l.usedAt ? { usedAt: l.usedAt } : {}),
      };
    });
  }

  add(input: {
    site: string;
    label?: string;
    username: string;
    password: string;
    agents?: string[] | 'all';
  }): LoginInfo {
    const key = this.need();
    const site = siteOf(input.site);
    const username = input.username.trim();
    if (!input.password) throw new Error('Type the password.');
    if (input.password.length > 1000 || username.length > 300) throw new Error('That is too long.');
    const id = `login-${randomUUID().slice(0, 8)}`;
    const data = this.read();
    data.logins.push({
      id,
      site,
      label: (input.label?.trim() || new URL(site).hostname).slice(0, 80),
      username: seal(key, username, binding(id, site, 'username')),
      password: seal(key, input.password, binding(id, site, 'password')),
      agents: input.agents ?? [],
      createdAt: Date.now(),
    });
    this.write(data);
    return this.list().find((l) => l.id === id) as LoginInfo;
  }

  update(id: string, patch: { label?: string; agents?: string[] | 'all'; trusted?: string[] }): LoginInfo {
    const data = this.read();
    const l = data.logins.find((x) => x.id === id);
    if (!l) throw new Error('No such login.');
    if (patch.label !== undefined) l.label = patch.label.trim().slice(0, 80) || l.label;
    if (patch.agents !== undefined) {
      l.agents = patch.agents;
      // Who no longer may use it, no longer skips the question either.
      const agents = patch.agents;
      if (agents !== 'all') l.trusted = (l.trusted ?? []).filter((a) => agents.includes(a));
    }
    if (patch.trusted !== undefined) l.trusted = patch.trusted;
    this.write(data);
    return this.list().find((x) => x.id === id) as LoginInfo;
  }

  remove(id: string): boolean {
    const data = this.read();
    const before = data.logins.length;
    data.logins = data.logins.filter((l) => l.id !== id);
    if (data.logins.length === before) return false;
    this.write(data);
    return true;
  }

  /** The logins one bot may use. */
  forAgent(agentId: string): LoginInfo[] {
    return this.list().filter((l) => l.agents === 'all' || l.agents.includes(agentId));
  }

  /** The values, for the daemon's own hands only (signin.ts). */
  reveal(id: string): SavedLogin {
    const key = this.need();
    const l = this.read().logins.find((x) => x.id === id);
    if (!l) throw new Error('No such login.');
    return {
      ...l,
      username: open(key, l.username, binding(l.id, l.site, 'username')),
      password: open(key, l.password, binding(l.id, l.site, 'password')),
    };
  }

  /** The owner said "always" for this bot and login. */
  trust(id: string, agentId: string): void {
    const data = this.read();
    const l = data.logins.find((x) => x.id === id);
    if (!l) return;
    l.trusted = [...new Set([...(l.trusted ?? []), agentId])];
    this.write(data);
  }

  used(id: string): void {
    const data = this.read();
    const l = data.logins.find((x) => x.id === id);
    if (!l) return;
    l.usedAt = Date.now();
    this.write(data);
  }

  /** Every saved value, so outputs, logs and outgoing messages can be cleaned of them. */
  values(): string[] {
    if (!this.key) return [];
    const out: string[] = [];
    for (const l of this.read().logins) {
      for (const field of ['password', 'username'] as const) {
        try {
          const v = open(this.key, l[field], binding(l.id, l.site, field));
          // A short username ("bob") would hide ordinary words everywhere; passwords always count.
          if (field === 'password' ? v.length > 0 : v.length >= 6) out.push(v);
        } catch {
          /* a value that no longer opens is simply not shown anywhere */
        }
      }
    }
    return out;
  }
}
