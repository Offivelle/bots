import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { packaged, paths } from '@offivelle/runtime';
import { VaultIndex } from './vault-index.ts';

/** The owner's own vaults that Offivelle Bots must never write to (by folder name). */
const PROTECTED_NAMES = ['THEORIST Brain'];
/** Offivelle's own folder inside the vault (.myworld before the rename: moved on first start). */
const OWN = '.offivelle';
const OLD_OWN = '.myworld';
const MARKER = join(OWN, 'vault.json');
const STATE = join(OWN, 'state.json');
/** Text files copied into the vault with a deliverable (others are referenced by path). */
const COPYABLE = new Set(['.md', '.txt', '.csv', '.json', '.html', '.svg', '.yaml', '.yml', '.tsv']);
const MAX_COPY_BYTES = 2 * 1024 * 1024;
const COMMIT_DELAY_MS = 4000;
/** A note the owner has open and touched this recently is left alone for now. */
const OPEN_GUARD_MS = 60_000;

/**
 * Where the company memory lives, chosen once and remembered (runtime/vault-path) so it never
 * moves: OFFIVELLE_VAULT if set; else the folder used before; else, for a new desktop install,
 * ~/Offivelle Vault (no Documents-folder permission prompt) and, from source, ~/Documents. A vault
 * made before the app was renamed keeps its folder ("MY-WORLD Vault").
 */
export function defaultVaultPath(): string {
  if (process.env.OFFIVELLE_VAULT) return process.env.OFFIVELLE_VAULT;
  const remembered = join(paths().runtime, 'vault-path');
  try {
    const known = readFileSync(remembered, 'utf8').trim();
    if (known) return known;
  } catch {
    // first start: choose below
  }
  const base = packaged() ? homedir() : join(homedir(), 'Documents');
  const before = join(base, 'MY-WORLD Vault');
  const chosen = existsSync(before) ? before : join(base, 'Offivelle Vault');
  try {
    mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
    writeFileSync(remembered, `${chosen}\n`, { mode: 0o600 });
  } catch {
    // can't remember it: the same rule picks the same folder next time
  }
  return chosen;
}

/**
 * Whether git can run without bothering the owner. On a Mac without Apple's developer tools,
 * /usr/bin/git is only a stub that pops up an "install developer tools" dialog.
 */
export function gitReady(): boolean {
  if (process.platform !== 'darwin') return true;
  try {
    execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** Safe file name for a note title. */
export function noteName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return cleaned || 'Untitled';
}

export interface SearchHit {
  path: string;
  snippet: string;
  score: number;
}

/**
 * The Offivelle Bots vault: an Obsidian vault that Offivelle Bots is the single writer for. Writes are
 * queued, atomic (temp file + rename) and never clobber the owner's edits; notes the owner
 * has open are left until they're done; each batch is committed to the vault's own git.
 */
/**
 * A note's place inside the vault is always written with forward slashes ("Memory/Prices.md"),
 * on every system: it is shown to people, kept in the record and used in links.
 */
const slashes = (p: string) => (sep === '/' ? p : p.split(sep).join('/'));

export class Vault {
  readonly root: string;
  private queue: Promise<unknown> = Promise.resolve();
  private written: Record<string, string> = {};
  private commitTimer?: NodeJS.Timeout;
  private commitNotes: string[] = [];
  private ready = false;
  private index: VaultIndex | null = null;
  private indexedAt = 0;
  /** Commit each batch of writes to the vault's own git history. */
  private readonly git: boolean;

  constructor(root = defaultVaultPath(), opts: { git?: boolean } = {}) {
    this.root = resolve(root);
    this.git = opts.git ?? true;
    Vault.guard(this.root);
  }

  /** Refuse the owner's other vaults (by name, or any Obsidian vault without our marker). */
  static guard(root: string): void {
    const parts = normalize(root).split(sep);
    if (PROTECTED_NAMES.some((n) => parts.includes(n))) {
      throw new Error(`refusing to write inside "${root}" — that's one of your own vaults`);
    }
    if (
      existsSync(join(root, '.obsidian')) &&
      !existsSync(join(root, MARKER)) &&
      !existsSync(join(root, OLD_OWN, 'vault.json'))
    ) {
      throw new Error(`"${root}" is another Obsidian vault — Offivelle Bots only writes to its own`);
    }
  }

  /** Create the vault (folders, README, marker, git) if it isn't there yet. */
  ensure(companyName: string): void {
    if (this.ready) return;
    Vault.guard(this.root);
    // A vault made before the rename: its own folder takes the new name.
    if (existsSync(join(this.root, OLD_OWN, 'vault.json')) && !existsSync(join(this.root, OWN))) {
      try {
        renameSync(join(this.root, OLD_OWN), join(this.root, OWN));
      } catch {
        /* stays where it is; a new folder is made beside it */
      }
    }
    for (const d of ['Agents', 'Journal', 'Deliverables', 'Memory', 'Inbox', OWN]) {
      mkdirSync(join(this.root, d), { recursive: true });
    }
    if (!existsSync(join(this.root, MARKER))) {
      writeFileSync(
        join(this.root, MARKER),
        `${JSON.stringify({ createdBy: 'Offivelle', createdAt: new Date().toISOString(), version: 1 }, null, 2)}\n`,
      );
    }
    // An Obsidian Bases view over the notes Offivelle Bots writes (by their front-matter properties).
    // (Vaults from before the rename have it as MY-WORLD.base.)
    if (!existsSync(join(this.root, 'Offivelle.base')) && !existsSync(join(this.root, 'MY-WORLD.base'))) {
      writeFileSync(
        join(this.root, 'Offivelle.base'),
        [
          'views:',
          '  - type: table',
          '    name: Deliverables',
          '    filters:',
          '      and:',
          '        - type == "deliverable"',
          '    order:',
          '      - file.name',
          '      - agent',
          '      - department',
          '      - date',
          '  - type: table',
          '    name: Memory',
          '    filters:',
          '      and:',
          '        - type == "memory"',
          '    order:',
          '      - file.name',
          '      - by',
          '      - date',
          '  - type: table',
          '    name: Team',
          '    filters:',
          '      and:',
          '        - type == "agent"',
          '    order:',
          '      - file.name',
          '      - role',
          '      - department',
          '      - brain',
          '      - model',
          '  - type: table',
          '    name: Memory tidy-ups',
          '    filters:',
          '      and:',
          '        - type == "dream"',
          '    order:',
          '      - file.name',
          '      - date',
          '',
        ].join('\n'),
      );
    }
    if (!existsSync(join(this.root, 'README.md'))) {
      writeFileSync(
        join(this.root, 'README.md'),
        [
          `# ${companyName} — Offivelle Vault`,
          '',
          'This vault is written by Offivelle Bots, your AI company. Read anything; edit freely — Offivelle Bots never',
          'overwrites your changes (it writes a separate "(update)" note instead).',
          '',
          '- **Journal/** — what happened each day: finished tasks, hires, decisions.',
          '- **Deliverables/** — every finished task, by department, with the files the agent made.',
          '- **Memory/** — things agents asked to remember and you approved. Agents search these.',
          '- **Agents/** — a profile for each agent.',
          '- **Inbox/** — drop notes here for your CEO to read.',
          '',
        ].join('\n'),
      );
    }
    // Older vaults: keep the search index out of the vault's history.
    if (existsSync(join(this.root, '.gitignore'))) {
      const gi = readFileSync(join(this.root, '.gitignore'), 'utf8');
      if (!gi.includes('.offivelle/index.db'))
        writeFileSync(join(this.root, '.gitignore'), `${gi.replace(/\s*$/, '\n')}.offivelle/index.db*\n`);
    }
    if (!existsSync(join(this.root, '.gitignore'))) {
      writeFileSync(
        join(this.root, '.gitignore'),
        '.obsidian/workspace*.json\n.trash/\n.DS_Store\n.offivelle/index.db*\n',
      );
    }
    try {
      this.written = JSON.parse(readFileSync(join(this.root, STATE), 'utf8')) as Record<string, string>;
    } catch {
      this.written = {};
    }
    if (this.git && !existsSync(join(this.root, '.git'))) {
      execFile('git', ['-C', this.root, 'init', '-q', '-b', 'main'], () =>
        this.scheduleCommit('Vault created'),
      );
    }
    try {
      this.index = new VaultIndex(this.root, join(this.root, OWN, 'index.db'));
      this.index.sync(this.notes());
      this.indexedAt = Date.now();
    } catch {
      this.index = null; // search falls back to scanning the notes
    }
    this.ready = true;
  }

  private abs(rel: string): string {
    const abs = resolve(this.root, rel);
    if (!abs.startsWith(`${this.root}${sep}`)) throw new Error(`"${rel}" is outside the vault`);
    return abs;
  }

  /** True if the owner has this note open in Obsidian and changed it a moment ago. */
  private busy(rel: string): boolean {
    try {
      const ws = readFileSync(join(this.root, '.obsidian', 'workspace.json'), 'utf8');
      if (!ws.includes(JSON.stringify(rel).slice(1, -1))) return false;
      return Date.now() - statSync(this.abs(rel)).mtimeMs < OPEN_GUARD_MS;
    } catch {
      return false;
    }
  }

  private atomicWrite(rel: string, content: string) {
    const abs = this.abs(rel);
    mkdirSync(dirname(abs), { recursive: true });
    const tmp = join(dirname(abs), `.${basename(abs)}.${process.pid}.tmp`);
    writeFileSync(tmp, content);
    renameSync(tmp, abs);
    this.written[rel] = sha(content);
    this.dirty = true;
    writeFileSync(join(this.root, STATE), `${JSON.stringify(this.written)}\n`);
  }

  private enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async whenFree(rel: string) {
    for (let i = 0; i < 10 && this.busy(rel); i++) await new Promise((r) => setTimeout(r, 15_000));
  }

  /**
   * Write a note Offivelle Bots owns (a profile). If the owner edited it since Offivelle Bots last wrote it,
   * their version stays and the new one goes next to it as "<name> (update).md".
   */
  replace(rel: string, content: string, why: string): Promise<string> {
    return this.enqueue(async () => {
      await this.whenFree(rel);
      const abs = this.abs(rel);
      let target = rel;
      if (existsSync(abs)) {
        const current = readFileSync(abs, 'utf8');
        if (current === content) return rel;
        if (this.written[rel] && this.written[rel] !== sha(current)) {
          target = rel.replace(/\.md$/, ' (update).md');
        }
      }
      this.atomicWrite(target, content);
      this.scheduleCommit(why);
      return target;
    });
  }

  /** Add to the end of a note (the daily journal), creating it with `header` if needed. */
  append(rel: string, text: string, header: string, why: string): Promise<string> {
    return this.enqueue(async () => {
      await this.whenFree(rel);
      const abs = this.abs(rel);
      const current = existsSync(abs) ? readFileSync(abs, 'utf8') : header;
      this.atomicWrite(rel, `${current.replace(/\s*$/, '\n')}${text}\n`);
      this.scheduleCommit(why);
      return rel;
    });
  }

  /** A new note; never replaces an existing one ("Title 2.md" instead). Returns its path. */
  create(rel: string, content: string, why: string): Promise<string> {
    return this.enqueue(() => {
      let target = rel;
      for (let n = 2; existsSync(this.abs(target)); n++) target = rel.replace(/\.md$/, ` ${n}.md`);
      this.atomicWrite(target, content);
      this.scheduleCommit(why);
      return target;
    });
  }

  /** Copy an agent's file into the vault (text files only, ≤ 2 MB). Returns the vault path or null. */
  copyIn(src: string, relDir: string, why: string): Promise<string | null> {
    return this.enqueue(() => {
      if (!COPYABLE.has(extname(src).toLowerCase())) return null;
      try {
        if (statSync(src).size > MAX_COPY_BYTES) return null;
      } catch {
        return null;
      }
      let target = slashes(join(relDir, basename(src)));
      for (let n = 2; existsSync(this.abs(target)); n++) {
        target = slashes(join(relDir, `${basename(src, extname(src))} ${n}${extname(src)}`));
      }
      mkdirSync(dirname(this.abs(target)), { recursive: true });
      copyFileSync(src, this.abs(target));
      this.dirty = true;
      this.scheduleCommit(why);
      return target;
    });
  }

  read(rel: string): string | null {
    try {
      return readFileSync(this.abs(rel), 'utf8');
    } catch {
      return null;
    }
  }

  /** Notes in the vault (markdown), newest first. */
  notes(dir = ''): string[] {
    const out: Array<{ rel: string; mtime: number }> = [];
    const walk = (d: string) => {
      let entries: string[] = [];
      try {
        entries = readdirSync(join(this.root, d));
      } catch {
        return;
      }
      for (const name of entries) {
        if (name.startsWith('.')) continue;
        const rel = d ? `${d}/${name}` : name;
        const st = statSync(join(this.root, rel));
        if (st.isDirectory()) walk(rel);
        else if (name.endsWith('.md')) out.push({ rel, mtime: st.mtimeMs });
      }
    };
    walk(dir);
    return out.sort((a, b) => b.mtime - a.mtime).map((x) => x.rel);
  }

  /** Simple full-text search: notes that contain the query's words, best matches first. */
  /** Ranked full-text search (SQLite FTS5); also sees notes the owner edited in Obsidian. */
  search(query: string, limit = 6): SearchHit[] {
    if (this.index) {
      try {
        if (Date.now() - this.indexedAt > 30_000 || this.dirty) {
          this.index.sync(this.notes());
          this.indexedAt = Date.now();
          this.dirty = false;
        }
        return this.index.search(query, limit);
      } catch {
        // fall through to the scan
      }
    }
    return this.scan(query, limit);
  }

  private dirty = false;

  /** Simple scan (used when the index isn't available). */
  private scan(query: string, limit: number): SearchHit[] {
    const words = query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2);
    if (words.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const rel of this.notes()) {
      if (rel === 'README.md') continue;
      const text = this.read(rel) ?? '';
      const lower = text.toLowerCase();
      const title = rel.toLowerCase();
      let score = 0;
      for (const w of words) {
        let at = lower.indexOf(w);
        let n = 0;
        while (at !== -1 && n < 20) {
          n++;
          at = lower.indexOf(w, at + w.length);
        }
        score += n + (title.includes(w) ? 5 : 0);
      }
      if (score === 0) continue;
      if (rel.startsWith('Memory/')) score *= 1.5;
      const first = Math.max(
        0,
        ...words
          .map((w) => lower.indexOf(w))
          .filter((i) => i >= 0)
          .slice(0, 1),
      );
      const snippet = text
        .slice(Math.max(0, first - 120), first + 280)
        .replace(/\s+/g, ' ')
        .trim();
      hits.push({ path: rel, snippet, score });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  private scheduleCommit(why: string) {
    if (!this.git) return;
    this.commitNotes.push(why);
    if (this.commitTimer) return;
    this.commitTimer = setTimeout(() => {
      this.commitTimer = undefined;
      const notes = [...new Set(this.commitNotes)];
      this.commitNotes = [];
      const msg = notes.length === 1 ? notes[0] : `${notes[0]} (+${notes.length - 1} more)`;
      const git = (args: string[], cb?: () => void) =>
        execFile(
          'git',
          ['-C', this.root, '-c', 'user.name=Offivelle', '-c', 'user.email=offivelle@localhost', ...args],
          () => cb?.(),
        );
      git(['add', '-A'], () => git(['commit', '-q', '-m', `Offivelle: ${msg}`]));
    }, COMMIT_DELAY_MS);
    this.commitTimer.unref?.();
  }

  /** Wait for queued writes (tests, shutdown). */
  flush(): Promise<unknown> {
    return this.queue;
  }

  /** Vault-relative path for display and obsidian:// links. */
  rel(abs: string): string {
    return slashes(relative(this.root, abs));
  }
}
