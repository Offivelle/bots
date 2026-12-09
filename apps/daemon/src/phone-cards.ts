import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Approval } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';

/**
 * Buttons on the phone (a Telegram message, a notification) are "cards". Each card is a random
 * id that stands for one request, the fingerprint it showed, and when it was sent:
 * - it can't be guessed (96 random bits) and works only for that one request;
 * - it stops working once the request is decided;
 * - an old one can't approve (see the company's phoneApprovalHours).
 * Kept in ~/.offivelle/runtime/phone-cards.json (owner-only), so they survive a restart.
 */

export type CardVia = 'telegram' | 'push';

export interface Card {
  approvalId: string;
  /** The request's fingerprint when the card was sent. */
  fingerprint: string;
  /** When it was sent. */
  at: number;
  via: CardVia;
}

/** At most this many cards are kept, and none older than two weeks. */
const KEEP = 500;
const KEEP_MS = 14 * 86_400_000;

export class PhoneCards {
  private readonly file = join(paths().runtime, 'phone-cards.json');
  private cards: Record<string, Card>;

  constructor() {
    this.cards = this.load();
  }

  private load(): Record<string, Card> {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Card>;
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  private save() {
    try {
      mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
      writeFileSync(this.file, JSON.stringify(this.cards), { mode: 0o600 });
      chmodSync(this.file, 0o600);
    } catch {
      // not kept: the cards still work until Offivelle Bots restarts
    }
  }

  /** A new card for this request as it is now. */
  issue(a: Approval, via: CardVia): string {
    const id = randomBytes(12).toString('base64url');
    this.cards[id] = { approvalId: a.id, fingerprint: a.fingerprint ?? '', at: Date.now(), via };
    const old = Date.now() - KEEP_MS;
    const ids = Object.keys(this.cards);
    for (const [i, k] of ids.entries()) {
      if (i < ids.length - KEEP || (this.cards[k]?.at ?? 0) < old) delete this.cards[k];
    }
    this.save();
    return id;
  }

  get(id: string): Card | undefined {
    return Object.hasOwn(this.cards, id) ? this.cards[id] : undefined;
  }

  /** The request was decided: every card for it stops working. */
  forget(approvalId: string): void {
    let changed = false;
    for (const [k, c] of Object.entries(this.cards)) {
      if (c.approvalId !== approvalId) continue;
      delete this.cards[k];
      changed = true;
    }
    if (changed) this.save();
  }
}
