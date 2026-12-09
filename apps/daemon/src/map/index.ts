import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompanyMap } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';
import { agentFolders } from '../agent-files.ts';
import type { EventLog } from '../event-log.ts';
import type { Vault } from '../vault.ts';
import { buildMap, type MapSources } from './build.ts';

export { buildMap } from './build.ts';
export { mapExplain, mapFind, mapOverview, mapPath } from './query.ts';

/** Folders that are not an agent's work (fetched or built from it, or another tool's records). */
const SKIP = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  '.next',
  '.cache',
  'target',
]);
/** Files whose words are read (for what they pull in and the pieces inside them). */
const TEXT = /\.(html?|css|m?js|cjs|jsx|tsx?|py|md|txt|json|ya?ml|toml|csv|svg)$/i;
const MAX_FILES_EACH = 400;
const MAX_NOTES = 800;
const MAX_TEXT = 200_000;
/** A fresh map is built at most this often, however many ask. */
const MIN_AGE_MS = 3000;
/** Files can change without an event (the owner edits a note in Obsidian): look again after this. */
const MAX_AGE_MS = 60_000;

/** The files in an agent's own folders, with the words of the ones that are text. Links are never followed. */
export function agentWork(agentId: string, folders: readonly string[]): MapSources['files'][number][] {
  const out: Array<{ agentId: string; path: string; text?: string }> = [];
  const seen = new Set<string>();
  const walk = (root: string, rel: string): void => {
    if (out.length >= MAX_FILES_EACH) return;
    let names: string[];
    try {
      names = readdirSync(join(root, rel)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (out.length >= MAX_FILES_EACH) return;
      if (SKIP.has(name) || name.startsWith('.')) continue;
      const inside = rel ? `${rel}/${name}` : name;
      const full = join(root, inside);
      let stat: ReturnType<typeof lstatSync>;
      try {
        stat = lstatSync(full);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(root, inside);
      else if (stat.isFile() && !seen.has(inside)) {
        seen.add(inside);
        let text: string | undefined;
        if (TEXT.test(name) && stat.size <= MAX_TEXT) {
          try {
            text = readFileSync(full, 'utf8');
          } catch {
            text = undefined;
          }
        }
        out.push({ agentId, path: inside, ...(text !== undefined ? { text } : {}) });
      }
    }
  };
  for (const root of folders) walk(root, '');
  return out;
}

/**
 * The company's Map, kept fresh: built again when something happened (a new event) or enough
 * time passed, and otherwise handed out as it is. Everything is read from this computer.
 */
export class CompanyMaps {
  private cached: { map: CompanyMap; seq: number; at: number } | null = null;

  constructor(
    private readonly log: EventLog,
    private readonly vault?: Vault,
    private readonly home: string = paths().home,
  ) {}

  get(now = Date.now()): CompanyMap {
    const c = this.cached;
    if (c) {
      const age = now - c.at;
      if (age < MIN_AGE_MS || (c.seq === this.log.seq && age < MAX_AGE_MS)) return c.map;
    }
    const state = this.log.state;
    const notes: Array<{ path: string; text: string }> = [];
    if (this.vault) {
      for (const path of this.vault.notes().slice(0, MAX_NOTES)) {
        const text = this.vault.read(path);
        if (text !== null) notes.push({ path, text: text.slice(0, MAX_TEXT) });
      }
    }
    const files = Object.values(state.agents)
      .filter((a) => a.kind === 'managed')
      .flatMap((a) => agentWork(a.id, agentFolders(a, this.home)));
    // The steps that changed files, from the newest few thousand events.
    const events = this.log
      .sinceOf(Math.max(0, this.log.seq - 5000), ['tool.finished'])
      .filter((e) => e.tool && ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(e.tool.name));
    const map = buildMap({ state, notes, files, events, now });
    this.cached = { map, seq: this.log.seq, at: now };
    return map;
  }
}
