import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { AgentEvent, type NewAgentEvent, SetupFix, type WorldState } from '@offivelle/protocol';
import { initialWorldState, migrateState, reduce } from '@offivelle/world-core';
import Database from 'better-sqlite3';
import { ulid } from 'ulid';

const SNAPSHOT_EVERY = 1000;

export interface ChatLine {
  seq: number;
  ts: number;
  /** "colleague" = another agent (or the owner, relayed): tasks, reports, decisions. */
  from: 'owner' | 'agent' | 'colleague';
  /** Who, for colleague lines. */
  name?: string;
  content: string;
  attachments?: Array<{ name: string; path: string; mime: string }>;
  /** The turn was cut short: offer to send the owner's message again. */
  retry?: boolean;
  /** The agent couldn't run until a setup step is done (sign in, install…): offer that step. */
  fix?: SetupFix;
}

/**
 * The append-only event log and the live world state folded from it.
 * This process is the single writer: every event gets its `seq` here, in order.
 */
export class EventLog {
  private readonly db: Database.Database;
  private readonly insertStmt: Database.Statement;
  private readonly sinceStmt: Database.Statement;
  private readonly recentStmt: Database.Statement;
  private readonly snapshotStmt: Database.Statement;
  private readonly chatStmt: Database.Statement;
  private lastSeq: number;
  state: WorldState;

  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_agent ON events(agent_id, seq);
      CREATE TABLE IF NOT EXISTS snapshots (
        seq INTEGER PRIMARY KEY,
        ts INTEGER NOT NULL,
        state TEXT NOT NULL
      );
    `);
    this.insertStmt = this.db.prepare(
      'INSERT INTO events (seq, id, ts, kind, agent_id, body) VALUES (?, ?, ?, ?, ?, ?)',
    );
    this.sinceStmt = this.db.prepare('SELECT body FROM events WHERE seq > ? ORDER BY seq LIMIT ?');
    this.recentStmt = this.db.prepare('SELECT body FROM events ORDER BY seq DESC LIMIT ?');
    this.snapshotStmt = this.db.prepare('INSERT OR REPLACE INTO snapshots (seq, ts, state) VALUES (?, ?, ?)');
    this.chatStmt = this.db.prepare(
      "SELECT body FROM events WHERE agent_id = ? AND kind = 'message' ORDER BY seq DESC LIMIT ?",
    );

    const snap = this.db.prepare('SELECT seq, state FROM snapshots ORDER BY seq DESC LIMIT 1').get() as
      | { seq: number; state: string }
      | undefined;
    let state = snap ? migrateState(JSON.parse(snap.state) as WorldState) : initialWorldState();
    for (const ev of this.since(snap?.seq ?? 0, Number.MAX_SAFE_INTEGER)) state = reduce(state, ev);
    this.state = state;
    const max = this.db.prepare('SELECT MAX(seq) AS m FROM events').get() as { m: number | null };
    this.lastSeq = max.m ?? 0;
  }

  append(input: NewAgentEvent): AgentEvent {
    const seq = this.lastSeq + 1;
    const event = AgentEvent.parse({
      ...input,
      v: 1,
      id: input.id ?? ulid(),
      ts: input.ts ?? Date.now(),
      seq,
    });
    this.insertStmt.run(seq, event.id, event.ts, event.kind, event.agentId, JSON.stringify(event));
    this.lastSeq = seq;
    this.state = reduce(this.state, event);
    if (seq % SNAPSHOT_EVERY === 0) {
      this.snapshotStmt.run(seq, event.ts, JSON.stringify(this.state));
    }
    return event;
  }

  since(seq: number, limit = 5000): AgentEvent[] {
    return (this.sinceStmt.all(seq, limit) as Array<{ body: string }>).map(
      (r) => JSON.parse(r.body) as AgentEvent,
    );
  }

  /** Events of these kinds after `seq`, oldest first (the briefing reads only what it sums up). */
  sinceOf(seq: number, kinds: readonly string[]): AgentEvent[] {
    const marks = kinds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT body FROM events WHERE seq > ? AND kind IN (${marks}) ORDER BY seq`)
      .all(seq, ...kinds) as Array<{ body: string }>;
    return rows.map((r) => JSON.parse(r.body) as AgentEvent);
  }

  /** The last seq before a moment (0 when nothing is older). */
  seqBefore(ts: number): number {
    const row = this.db.prepare('SELECT MAX(seq) AS m FROM events WHERE ts < ?').get(ts) as {
      m: number | null;
    };
    return row.m ?? 0;
  }

  /** One agent's newest events, oldest first (its Screen: the story of what it did). */
  forAgent(agentId: string, limit = 300): AgentEvent[] {
    const rows = this.db
      .prepare('SELECT body FROM events WHERE agent_id = ? ORDER BY seq DESC LIMIT ?')
      .all(agentId, limit) as Array<{ body: string }>;
    return rows.map((r) => JSON.parse(r.body) as AgentEvent).reverse();
  }

  recent(n = 60): AgentEvent[] {
    return (this.recentStmt.all(n) as Array<{ body: string }>)
      .map((r) => JSON.parse(r.body) as AgentEvent)
      .reverse();
  }

  /** The current owner ↔ agent conversation (since the last reset), oldest first. */
  chat(agentId: string, limit = 200): ChatLine[] {
    const out: ChatLine[] = [];
    for (const row of this.chatStmt.all(agentId, limit) as Array<{ body: string }>) {
      const ev = JSON.parse(row.body) as AgentEvent;
      if (ev.data?.reset) break; // newest first: everything older belongs to a previous conversation
      const chat = ev.data?.chat as
        | { from?: string; name?: string; content?: string; attachments?: ChatLine['attachments'] }
        | undefined;
      if (
        chat &&
        (chat.from === 'owner' || chat.from === 'agent' || chat.from === 'colleague') &&
        typeof chat.content === 'string'
      ) {
        out.push({
          seq: ev.seq,
          ts: ev.ts,
          from: chat.from,
          ...(chat.name ? { name: chat.name } : {}),
          content: chat.content,
          ...(chat.attachments?.length ? { attachments: chat.attachments } : {}),
          ...(ev.data?.retry === true ? { retry: true } : {}),
          ...(SetupFix.safeParse(ev.data?.fix).success ? { fix: ev.data?.fix as SetupFix } : {}),
        });
      }
    }
    return out.reverse();
  }

  get seq(): number {
    return this.lastSeq;
  }

  /** A consistent copy of the database while it's in use (SQLite online backup). */
  async backup(dest: string): Promise<void> {
    await this.db.backup(dest);
  }

  close(): void {
    this.db.close();
  }
}
