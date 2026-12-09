import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { StepDetail, StepInput, StepResult } from '@offivelle/protocol';
import type { DetailPart } from '@offivelle/world-core';
import Database from 'better-sqlite3';

/** How many steps are kept in all; the oldest go first. */
const KEEP = 20_000;

/**
 * What the event log leaves out about each step of an agent's work: the command and what it
 * printed, a change's before and after, what was written to a file. The Screen fetches one when
 * the owner asks to see "the real thing" behind a step.
 *
 * Its own small file beside the world's data, so the event log stays light, backups stay small,
 * and deleting it loses nothing but these details. Everything in it was already shortened and
 * had its secrets removed (world-core/detail.ts); it never leaves this computer (the report a
 * person can send doesn't include it).
 */
export class Steps {
  private readonly db: Database.Database;
  private readonly getStmt: Database.Statement;
  private readonly putStmt: Database.Statement;
  private added = 0;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS steps (
        n INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL,
        use_id TEXT NOT NULL,
        run_id TEXT,
        ts INTEGER NOT NULL,
        tool TEXT NOT NULL,
        input TEXT,
        result TEXT,
        UNIQUE (agent_id, use_id)
      );
    `);
    this.getStmt = this.db.prepare('SELECT * FROM steps WHERE agent_id = ? AND use_id = ?');
    this.putStmt = this.db.prepare(`
      INSERT INTO steps (agent_id, use_id, run_id, ts, tool, input, result)
      VALUES (@agentId, @useId, @runId, @ts, @tool, @input, @result)
      ON CONFLICT (agent_id, use_id) DO UPDATE SET
        tool = CASE WHEN excluded.tool = '' THEN steps.tool ELSE excluded.tool END,
        input = COALESCE(excluded.input, steps.input),
        result = COALESCE(excluded.result, steps.result)
    `);
  }

  /** Keep a piece of a step: what it was given when it starts, what came back when it ends. */
  add(agentId: string, runId: string | undefined, part: DetailPart, ts = Date.now()): void {
    if (!part.useId || (!part.input && !part.result)) return;
    this.putStmt.run({
      agentId,
      useId: part.useId,
      runId: runId ?? null,
      ts,
      tool: part.tool ?? '',
      input: part.input ? JSON.stringify(part.input) : null,
      result: part.result ? JSON.stringify(part.result) : null,
    });
    this.added += 1;
    if (this.added % 500 === 0) this.trim();
  }

  get(agentId: string, useId: string): StepDetail | null {
    const row = this.getStmt.get(agentId, useId) as
      | {
          agent_id: string;
          use_id: string;
          run_id: string | null;
          ts: number;
          tool: string;
          input: string | null;
          result: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      useId: row.use_id,
      agentId: row.agent_id,
      ...(row.run_id ? { runId: row.run_id } : {}),
      tool: row.tool || 'tool',
      at: row.ts,
      ...(row.input ? { input: JSON.parse(row.input) as StepInput } : {}),
      ...(row.result ? { result: JSON.parse(row.result) as StepResult } : {}),
    };
  }

  /** An agent that is gone takes its details with it. */
  forget(agentId: string): void {
    this.db.prepare('DELETE FROM steps WHERE agent_id = ?').run(agentId);
  }

  /** Drop the oldest beyond what is kept. */
  trim(keep = KEEP): void {
    this.db
      .prepare('DELETE FROM steps WHERE n <= (SELECT n FROM steps ORDER BY n DESC LIMIT 1 OFFSET ?)')
      .run(keep);
  }

  close(): void {
    this.db.close();
  }
}
