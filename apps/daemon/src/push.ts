import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentEvent, Approval, Task, WorldState } from '@offivelle/protocol';
import { here, paths } from '@offivelle/runtime';

/**
 * Notifications on the owner's phone (Web Push), with nothing but node:crypto:
 * - the message is encrypted for that one phone (RFC 8291, "aes128gcm"), so Apple's or Google's
 *   push service carries it without being able to read it;
 * - the daemon proves who it is with its own key (VAPID, RFC 8292), made once and kept in
 *   ~/.offivelle/runtime/push.json (owner-only).
 */

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url');

export interface PushSubscriptionJSON {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface Stored {
  vapid: { publicKey: string; privateKey: string };
  subs: Array<PushSubscriptionJSON & { device?: string; added: number }>;
}

/**
 * Encrypts one message for one subscription (RFC 8291 §3.4, RFC 8188). `salt` and the sender's
 * key pair are random unless given (the RFC's example uses fixed ones).
 */
export function encrypt(
  plaintext: Uint8Array,
  ua: { p256dh: string; auth: string },
  fixed?: { salt: Uint8Array; privateKey: Uint8Array },
): Buffer {
  const uaPublic = unb64u(ua.p256dh);
  const authSecret = unb64u(ua.auth);
  const ecdh = createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = fixed?.salt ?? randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  // One record: the message, then the "last record" delimiter (0x02).
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final()]);
  const header = Buffer.alloc(21);
  Buffer.from(salt).copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body, cipher.getAuthTag()]);
}

/** A raw P-256 key pair (base64url) as a signing key. */
function signingKey(vapid: Stored['vapid']): KeyObject {
  const pub = unb64u(vapid.publicKey);
  return createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: vapid.privateKey,
      x: b64u(pub.subarray(1, 33)),
      y: b64u(pub.subarray(33, 65)),
    },
  });
}

/** The VAPID Authorization header for one push service (RFC 8292). */
export function vapidHeader(
  endpoint: string,
  vapid: Stored['vapid'],
  subject: string,
  now = Date.now(),
): string {
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 3600,
        sub: subject,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: signingKey(vapid),
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${unsigned}.${b64u(signature)}, k=${vapid.publicKey}`;
}

/** What a notification says, and where tapping it goes. */
export interface Note {
  title: string;
  body: string;
  /** Same tag = replaces the earlier one (e.g. one per request). */
  tag: string;
  /** Opened on tap, e.g. "/?dialog=approvals". */
  url: string;
  /** A request: Approve / Deny right on the notification where the phone allows it. */
  approvalId?: string;
  /** The one-time card those buttons answer with (one request, as shown, and it expires). */
  card?: string;
  urgent?: boolean;
}

/**
 * Which events reach the phone: requests, questions, and work the owner asked for being done.
 * `card` makes the one-time card a request's buttons answer with.
 */
export function noteFor(ev: AgentEvent, state: WorldState, card?: (a: Approval) => string): Note | null {
  const name = (id: string) => state.agents[id]?.name ?? 'Someone';
  if (ev.kind === 'approval.created') {
    const a = ev.data?.approval as Approval | undefined;
    if (a?.status !== 'pending') return null;
    return {
      title: a.kind === 'test' ? 'Test request from Offivelle Bots' : `${name(a.requestedBy)} needs your OK`,
      body:
        a.kind === 'test'
          ? 'Tap Approve or Deny to check notifications work. Nothing happens either way.'
          : a.title.slice(0, 180),
      tag: `approval-${a.id}`,
      url: '/?dialog=approvals',
      approvalId: a.id,
      ...(card ? { card: card(a) } : {}),
      urgent: true,
    };
  }
  // An agent asked for the owner's OK too often and was paused: one notice.
  if (ev.kind === 'alert' && ev.data?.notice === 'flood') {
    return {
      title: `${name(ev.agentId)} is paused`,
      body: here('They asked for your OK too often. Look at what they asked, then resume them on the Mac.'),
      tag: `flood-${ev.agentId}`,
      url: '/?dialog=approvals',
      urgent: true,
    };
  }
  if (ev.kind === 'message' && ev.data?.ask) {
    const chat = ev.data.chat as { from?: string; content?: string } | undefined;
    if (chat?.from !== 'agent' || !chat.content) return null;
    return {
      title: `${name(ev.agentId)} asks`,
      body: chat.content
        .replace(/^[❓\s]+/u, '')
        .replace(/[*_`#>]/g, '')
        .slice(0, 180),
      tag: `ask-${ev.agentId}`,
      url: `/?agent=${encodeURIComponent(ev.agentId)}`,
    };
  }
  if (ev.kind === 'task.state') {
    const t = ev.data?.task as Task | undefined;
    if (t?.createdBy !== 'owner' || (t.status !== 'done' && t.status !== 'failed')) return null;
    return {
      title: t.status === 'done' ? `${name(t.assigneeId)} finished` : `${name(t.assigneeId)} couldn’t finish`,
      body: t.title.slice(0, 180),
      tag: `task-${t.id}`,
      url: '/?dialog=tasks',
    };
  }
  return null;
}

export class Push {
  private readonly file = join(paths().runtime, 'push.json');
  private data: Stored;

  constructor(
    private readonly subject = 'https://offivelle.com',
    private readonly send: typeof fetch = fetch,
  ) {
    this.data = this.load();
  }

  private load(): Stored {
    if (existsSync(this.file)) {
      try {
        return JSON.parse(readFileSync(this.file, 'utf8')) as Stored;
      } catch {
        // unreadable: start again (phones subscribe again on their next visit)
      }
    }
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const fresh: Stored = {
      vapid: { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) },
      subs: [],
    };
    this.save(fresh);
    return fresh;
  }

  private save(data = this.data) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, JSON.stringify(data, null, 2), { mode: 0o600 });
    chmodSync(this.file, 0o600);
  }

  /** The key phones subscribe with (the "applicationServerKey"). */
  get publicKey(): string {
    return this.data.vapid.publicKey;
  }

  get devices(): number {
    return this.data.subs.length;
  }

  subscribe(sub: PushSubscriptionJSON, device?: string): void {
    const url = new URL(sub.endpoint);
    if (url.protocol !== 'https:') throw new Error('push endpoints are https');
    if (unb64u(sub.keys.p256dh).length !== 65 || unb64u(sub.keys.auth).length !== 16)
      throw new Error('not a push subscription');
    this.data.subs = [
      ...this.data.subs.filter((s) => s.endpoint !== sub.endpoint),
      {
        endpoint: sub.endpoint,
        keys: sub.keys,
        ...(device ? { device: device.slice(0, 80) } : {}),
        added: Date.now(),
      },
    ].slice(-10);
    this.save();
  }

  unsubscribe(endpoint: string): void {
    this.data.subs = this.data.subs.filter((s) => s.endpoint !== endpoint);
    this.save();
  }

  /** Sends to every subscribed phone; forgets the ones the push service says are gone. */
  async notify(note: Note): Promise<number> {
    const payload = Buffer.from(JSON.stringify(note));
    let delivered = 0;
    const gone: string[] = [];
    await Promise.all(
      this.data.subs.map(async (sub) => {
        try {
          const res = await this.send(sub.endpoint, {
            method: 'POST',
            headers: {
              Authorization: vapidHeader(sub.endpoint, this.data.vapid, this.subject),
              'Content-Encoding': 'aes128gcm',
              'Content-Type': 'application/octet-stream',
              TTL: '86400',
              Urgency: note.urgent ? 'high' : 'normal',
              Topic: note.tag.replace(/[^\w-]/g, '').slice(0, 32),
            },
            body: encrypt(payload, sub.keys),
          });
          if (res.status === 404 || res.status === 410) gone.push(sub.endpoint);
          else if (res.ok) delivered += 1;
        } catch {
          // offline for now: the next one may get through
        }
      }),
    );
    if (gone.length) {
      this.data.subs = this.data.subs.filter((s) => !gone.includes(s.endpoint));
      this.save();
    }
    return delivered;
  }
}
