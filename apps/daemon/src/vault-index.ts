import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';

export interface IndexHit {
  path: string;
  snippet: string;
  score: number;
}

/**
 * Full-text index of the vault (SQLite FTS5, ranked with BM25). Lives in the vault's hidden
 * `.offivelle` folder, is rebuilt from the notes at any time, and picks up the owner's own edits
 * in Obsidian on the next sync (by modification time).
 */
export class VaultIndex {
  private readonly db: Database.Database;

  constructor(
    private readonly root: string,
    file: string,
  ) {
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS notes (path TEXT PRIMARY KEY, mtime REAL NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(path UNINDEXED, title, body, tokenize = 'porter unicode61');
    `);
  }

  /** Bring the index up to date with the notes on disk. Returns how many notes changed. */
  sync(paths: string[]): number {
    const known = new Map(
      (this.db.prepare('SELECT path, mtime FROM notes').all() as Array<{ path: string; mtime: number }>).map(
        (r) => [r.path, r.mtime],
      ),
    );
    const del = this.db.prepare('DELETE FROM fts WHERE path = ?');
    const insert = this.db.prepare('INSERT INTO fts (path, title, body) VALUES (?, ?, ?)');
    const upsert = this.db.prepare('INSERT OR REPLACE INTO notes (path, mtime) VALUES (?, ?)');
    const drop = this.db.prepare('DELETE FROM notes WHERE path = ?');
    let changed = 0;
    const present = new Set(paths);
    this.db.transaction(() => {
      for (const rel of paths) {
        let mtime = 0;
        try {
          mtime = statSync(join(this.root, rel)).mtimeMs;
        } catch {
          continue;
        }
        if (known.get(rel) === mtime) continue;
        let body = '';
        try {
          body = readFileSync(join(this.root, rel), 'utf8');
        } catch {
          continue;
        }
        const title = rel.replace(/\.md$/, '').split('/').join(' ');
        del.run(rel);
        insert.run(rel, title, body.replace(/^---\n[\s\S]*?\n---\n/, ''));
        upsert.run(rel, mtime);
        changed++;
      }
      for (const rel of known.keys()) {
        if (!present.has(rel)) {
          del.run(rel);
          drop.run(rel);
          changed++;
        }
      }
    })();
    return changed;
  }

  /** Best matches: all words (prefix match) first, any word if that finds nothing. Memory ranks up. */
  search(query: string, limit = 6): IndexHit[] {
    const words = query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1)
      .slice(0, 12)
      .map((w) => `"${w.replace(/"/g, '')}"*`);
    if (words.length === 0) return [];
    const stmt = this.db.prepare(
      `SELECT path, snippet(fts, 2, '', '', ' … ', 32) AS snippet, bm25(fts, 0, 4.0, 1.0) AS rank
       FROM fts WHERE fts MATCH ? ORDER BY rank LIMIT ?`,
    );
    let rows = stmt.all(words.join(' AND '), limit * 3) as Array<{
      path: string;
      snippet: string;
      rank: number;
    }>;
    if (rows.length === 0 && words.length > 1) rows = stmt.all(words.join(' OR '), limit * 3) as typeof rows;
    return rows
      .map((r) => ({
        path: r.path,
        snippet: r.snippet.replace(/\s+/g, ' ').trim(),
        // bm25 is negative-is-better; flip it and favour approved memories.
        score: -r.rank * (r.path.startsWith('Memory/') ? 1.5 : 1),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  close(): void {
    this.db.close();
  }
}
