import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type InviteMember,
  type Member,
  type Role,
  SYSTEM_AGENT_ID,
  type UpdateMember,
} from '@offivelle/protocol';
import { cookieName, paths } from '@offivelle/runtime';
import { HttpError } from './company.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';

/**
 * The people in the company besides the owner. An invite is a one-time link (7 days); joining
 * gives that person their own key (a cookie), kept here only as a hash. Removing someone ends
 * their access at once.
 */

export interface Actor {
  /** "owner", or a member id. */
  id: string;
  name: string;
  role: Role;
  departments?: string[];
  /** The owner on a phone or another browser with its own key (Settings → Phone), not this Mac. */
  device?: { id: string; name: string; via: 'wifi' | 'tailscale' | 'other' };
}

/** (Per world: two worlds on one computer share the browser's cookies for localhost.) */
export const MEMBER_COOKIE = cookieName('mw_member');
const INVITE_DAYS = 7;

interface Keys {
  [memberId: string]: { tokenHash?: string; inviteHash?: string; inviteUntil?: number };
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export class Members {
  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
  ) {}

  private file = () => join(paths().runtime, 'members.json');

  private keys(): Keys {
    try {
      return JSON.parse(readFileSync(this.file(), 'utf8')) as Keys;
    } catch {
      return {};
    }
  }

  private saveKeys(keys: Keys) {
    mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
    writeFileSync(this.file(), JSON.stringify(keys), { mode: 0o600 });
    chmodSync(this.file(), 0o600);
  }

  private save(m: Member, text?: string) {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        ...(text ? { text } : {}),
        data: { change: { op: 'member.upsert', member: m } },
      }),
    );
  }

  private get(id: string): Member {
    const m = this.log.state.members[id];
    if (!m || m.status === 'removed') throw new HttpError(404, 'no such person');
    return m;
  }

  /** Invite someone: returns the one-time code for their link. */
  invite(input: InviteMember): { member: Member; code: string } {
    const active = Object.values(this.log.state.members).filter((m) => m.status !== 'removed');
    if (active.length >= 50) throw new HttpError(429, 'that is a lot of people — remove some first');
    const id = `m-${randomBytes(4).toString('hex')}`;
    const code = randomBytes(18).toString('base64url');
    const member: Member = {
      id,
      name: input.name,
      role: input.role,
      ...(input.departments?.length ? { departments: input.departments } : {}),
      status: 'invited',
      online: 0,
      invitedAt: Date.now(),
    };
    this.saveKeys({
      ...this.keys(),
      [id]: { inviteHash: hash(code), inviteUntil: Date.now() + INVITE_DAYS * 86_400_000 },
    });
    this.save(member, `Invited ${member.name} (${member.role})`);
    return { member, code };
  }

  /** A new link for someone (the old one stops working). */
  reinvite(id: string): string {
    this.get(id);
    const code = randomBytes(18).toString('base64url');
    const keys = this.keys();
    keys[id] = {
      ...(keys[id] ?? {}),
      inviteHash: hash(code),
      inviteUntil: Date.now() + INVITE_DAYS * 86_400_000,
    };
    this.saveKeys(keys);
    return code;
  }

  /** Someone opened their invite link: their own key, once. */
  join(code: string): { member: Member; token: string } {
    const h = hash(code);
    const keys = this.keys();
    const found = Object.entries(keys).find(([, k]) => k.inviteHash && sameHash(k.inviteHash, h));
    if (!found) throw new HttpError(401, 'This invite link is not valid (or was already used).');
    const [id, k] = found;
    if ((k.inviteUntil ?? 0) < Date.now())
      throw new HttpError(410, 'This invite link has expired — ask for a new one.');
    const member = this.get(id);
    const token = randomBytes(32).toString('base64url');
    keys[id] = { tokenHash: hash(token) };
    this.saveKeys(keys);
    const joined: Member = { ...member, status: 'active', joinedAt: member.joinedAt ?? Date.now() };
    this.save(joined, `${member.name} joined as ${member.role}`);
    return { member: joined, token };
  }

  /** Who a member key belongs to (active members only). */
  byToken(token: string | undefined): Actor | undefined {
    if (!token) return undefined;
    const h = hash(token);
    for (const [id, k] of Object.entries(this.keys())) {
      if (!k.tokenHash || !sameHash(k.tokenHash, h)) continue;
      const m = this.log.state.members[id];
      if (m?.status !== 'active') return undefined;
      return { id, name: m.name, role: m.role, ...(m.departments ? { departments: m.departments } : {}) };
    }
    return undefined;
  }

  update(id: string, patch: UpdateMember): Member {
    const m = this.get(id);
    const next: Member = { ...m, ...patch };
    this.save(next, patch.role && patch.role !== m.role ? `${m.name} is now ${patch.role}` : undefined);
    return next;
  }

  /** Remove someone: their key stops working immediately (open windows are closed by the server). */
  remove(id: string): void {
    const m = this.get(id);
    const keys = this.keys();
    delete keys[id];
    this.saveKeys(keys);
    this.save({ ...m, status: 'removed', online: 0 }, `Removed ${m.name}`);
  }

  /**
   * Sign someone out everywhere: their key stops working at once (open windows are closed by the
   * server). They stay in the company and come back with a new link.
   */
  signOut(id: string): Member {
    const m = this.get(id);
    const keys = this.keys();
    if (keys[id]) delete keys[id].tokenHash;
    this.saveKeys(keys);
    const next: Member = { ...m, status: 'invited', online: 0 };
    this.save(next, `Signed out ${m.name} — they need a new link to come back`);
    return next;
  }

  /** A window of theirs opened or closed. */
  presence(id: string, delta: 1 | -1): void {
    const m = this.log.state.members[id];
    if (m?.status !== 'active') return;
    const online = Math.max(0, (m.online ?? 0) + delta);
    if (online === m.online) return;
    this.save({ ...m, online, lastSeenAt: Date.now() });
  }
}

/** Can this person decide this approval? Owner and admins: all. Managers: their departments' everyday ones. */
export function canDecide(
  actor: Actor,
  approval: { kind: string; requestedBy: string },
  agentDepartment: string | undefined,
): boolean {
  if (actor.role === 'owner' || actor.role === 'admin') return true;
  if (actor.role !== 'manager') return false;
  if (!['tool', 'action', 'memory'].includes(approval.kind)) return false;
  return !actor.departments?.length || (!!agentDepartment && actor.departments.includes(agentDepartment));
}
