import { posix } from 'node:path';
import type { AgentEvent, CompanyMap, MapLink, MapLinkKind, MapNode, WorldState } from '@offivelle/protocol';

/**
 * Builds the Map from what is already on this computer: the company's state, the notes in its
 * memory, the files in the agents' folders and the record of who changed what. No AI is asked;
 * everything is read or worked out by plain rules, and each link says which of the two it is.
 */

export interface MapSources {
  state: WorldState;
  /** Notes of the company memory: path in the vault, and the text. */
  notes: ReadonlyArray<{ path: string; text: string }>;
  /** Files in agents' folders: whose, the path inside the folder, and the text when it is text. */
  files: ReadonlyArray<{ agentId: string; path: string; text?: string }>;
  /** The newest events (for "this agent changed this file for that task"). */
  events: ReadonlyArray<AgentEvent>;
  now?: number;
}

/** A map bigger than this is cut: the pieces inside files go first, then the least connected. */
export const MAP_MAX = 1500;

const noExt = (path: string) => path.replace(/\.[^./]+$/, '');
const baseName = (path: string) => path.split('/').pop() ?? path;

/** `[[Target]]`, `[[Target|shown]]`, `[[Target#part]]` in a note. */
export function wikiLinks(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]/g)) {
    const target = (m[1] ?? '').trim();
    if (target) out.add(target);
  }
  return [...out];
}

/** What a file pulls in from files beside it (paths as written, relative ones only). */
export function fileUses(path: string, text: string): string[] {
  const out = new Set<string>();
  const add = (ref: string | undefined) => {
    const clean = (ref ?? '').split(/[?#]/)[0]?.trim();
    if (!clean || /^([a-z]+:|\/\/|#|data:|mailto:)/i.test(clean)) return;
    if (clean.startsWith('.') || !clean.startsWith('/')) out.add(clean);
  };
  const ext = path.toLowerCase().split('.').pop() ?? '';
  if (['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(ext)) {
    for (const m of text.matchAll(/(?:from|import)\s+['"](\.{1,2}\/[^'"]+)['"]/g)) add(m[1]);
    for (const m of text.matchAll(/(?:require|import)\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) add(m[1]);
  } else if (ext === 'html' || ext === 'htm') {
    for (const m of text.matchAll(/<(?:script|img|iframe|source)\b[^>]*\bsrc\s*=\s*['"]([^'"]+)['"]/gi))
      add(m[1]);
    for (const m of text.matchAll(/<(?:link|a)\b[^>]*\bhref\s*=\s*['"]([^'"]+)['"]/gi)) add(m[1]);
  } else if (ext === 'css') {
    for (const m of text.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)/g)) add(m[1]);
    for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) add(m[1]);
  } else if (ext === 'py') {
    for (const m of text.matchAll(/^\s*from\s+(\.+[\w.]*)\s+import\b/gm)) {
      const dots = /^\.+/.exec(m[1] ?? '')?.[0].length ?? 1;
      const rest = (m[1] ?? '').slice(dots).replace(/\./g, '/');
      add(`${dots > 1 ? '../'.repeat(dots - 1) : './'}${rest}`);
    }
  } else if (ext === 'md') {
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) add(m[1]);
  }
  return [...out];
}

/** The named pieces a file is made of (functions, classes, a page's sections), found by their spelling. */
export function filePieces(path: string, text: string): string[] {
  const out = new Set<string>();
  const ext = path.toLowerCase().split('.').pop() ?? '';
  if (['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(ext)) {
    for (const m of text.matchAll(
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm,
    ))
      out.add(m[1] ?? '');
    for (const m of text.matchAll(/^(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm))
      out.add(m[1] ?? '');
    for (const m of text.matchAll(/^export\s+(?:const|let)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1] ?? '');
  } else if (ext === 'py') {
    for (const m of text.matchAll(/^(?:async\s+)?def\s+([A-Za-z_]\w*)/gm)) out.add(m[1] ?? '');
    for (const m of text.matchAll(/^class\s+([A-Za-z_]\w*)/gm)) out.add(m[1] ?? '');
  } else if (ext === 'html' || ext === 'htm' || ext === 'md') {
    const heads =
      ext === 'md'
        ? [...text.matchAll(/^#{1,2}\s+(.+)$/gm)].map((m) => m[1] ?? '')
        : [...text.matchAll(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi)].map((m) =>
            (m[1] ?? '').replace(/<[^>]+>/g, ''),
          );
    for (const h of heads) {
      const title = h.replace(/\s+/g, ' ').trim();
      if (title) out.add(title.length > 60 ? `${title.slice(0, 59)}…` : title);
    }
  }
  out.delete('');
  return [...out].slice(0, 30);
}

export function buildMap(src: MapSources): CompanyMap {
  const nodes = new Map<string, MapNode>();
  const links = new Map<string, MapLink>();
  const node = (n: Omit<MapNode, 'links'>) => {
    if (!nodes.has(n.id)) nodes.set(n.id, { ...n, links: 0 });
  };
  const link = (from: string, to: string, kind: MapLinkKind, sure: boolean) => {
    if (from === to || !nodes.has(from) || !nodes.has(to)) return;
    const key = `${from}>${kind}>${to}`;
    const had = links.get(key);
    // Seen in a record once, it is sure, whatever a guess said before.
    if (had) had.sure ||= sure;
    else links.set(key, { from, to, kind, sure });
  };
  const { state } = src;

  // ── The company: rooms of people, and what they are doing ──
  for (const d of Object.values(state.departments)) {
    node({ id: `department:${d.id}`, kind: 'department', label: d.name, group: d.name });
  }
  const groupOf = (agentId: string) => {
    const a = state.agents[agentId];
    return (a && state.departments[a.departmentId]?.name) || 'Company';
  };
  for (const a of Object.values(state.agents)) {
    if (a.kind !== 'managed') continue;
    node({ id: `agent:${a.id}`, kind: 'agent', label: a.name, about: a.role, group: groupOf(a.id) });
    link(`agent:${a.id}`, `department:${a.departmentId}`, 'works_in', true);
  }
  for (const t of Object.values(state.tasks)) {
    node({
      id: `task:${t.id}`,
      kind: 'task',
      label: t.title,
      about: t.status,
      group: groupOf(t.assigneeId),
    });
    link(`agent:${t.assigneeId}`, `task:${t.id}`, 'does', true);
    if (t.createdBy !== 'owner') link(`agent:${t.createdBy}`, `task:${t.id}`, 'asked_for', true);
  }
  for (const c of Object.values(state.connections ?? {})) {
    node({ id: `app:${c.id}`, kind: 'app', label: c.name, about: c.status, group: 'Apps' });
    const who = c.agents ?? Object.values(state.agents).map((a) => a.id);
    for (const id of who) link(`agent:${id}`, `app:${c.id}`, 'may_use', true);
  }

  // ── The company memory: notes and the links people and agents wrote between them ──
  const noteByName = new Map<string, string>();
  for (const n of src.notes) {
    const path = n.path.replace(/\\/g, '/');
    const folder = path.includes('/') ? (path.split('/')[0] ?? 'Memory') : 'Memory';
    node({ id: `note:${path}`, kind: 'note', label: noExt(baseName(path)), about: folder, group: folder });
    noteByName.set(noExt(path).toLowerCase(), `note:${path}`);
    // A link by the bare name works too, as in Obsidian (the first note of that name wins).
    const bare = noExt(baseName(path)).toLowerCase();
    if (!noteByName.has(bare)) noteByName.set(bare, `note:${path}`);
  }
  for (const n of src.notes) {
    const from = `note:${n.path.replace(/\\/g, '/')}`;
    for (const target of wikiLinks(n.text)) {
      const to = noteByName.get(noExt(target).toLowerCase());
      if (to) link(from, to, 'links_to', true);
    }
  }

  // ── What the agents made: files, what they pull in, and the pieces inside them ──
  const fileId = (agentId: string, path: string) => `file:${agentId}/${path}`;
  const have = new Set(src.files.map((f) => fileId(f.agentId, f.path)));
  for (const f of src.files) {
    const owner = state.agents[f.agentId];
    const folder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    node({
      id: fileId(f.agentId, f.path),
      kind: 'file',
      label: baseName(f.path),
      about: folder ? `${owner?.name ?? f.agentId} · ${folder}` : (owner?.name ?? f.agentId),
      group: `${owner?.name ?? f.agentId}’s files`,
    });
  }
  for (const f of src.files) {
    if (!f.text) continue;
    const from = fileId(f.agentId, f.path);
    const dir = posix.dirname(f.path);
    for (const ref of fileUses(f.path, f.text)) {
      const want = posix.normalize(posix.join(dir, ref));
      if (want.startsWith('..')) continue;
      // As written, or with the ending a program would add.
      const to = [
        want,
        ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '/index.ts', '/index.js'].map((e) => want + e),
      ]
        .map((p) => fileId(f.agentId, p))
        .find((id) => have.has(id));
      if (to) link(from, to, 'uses', true);
    }
    for (const piece of filePieces(f.path, f.text)) {
      const id = `piece:${f.agentId}/${f.path}#${piece}`;
      node({ id, kind: 'piece', label: piece, about: baseName(f.path), group: nodes.get(from)?.group ?? '' });
      // Found by how it is spelled, not by understanding the program: it may be wrong.
      link(from, id, 'has', false);
    }
  }

  // ── Who changed what, for which task (from the record of each step) ──
  for (const e of src.events) {
    if (e.kind === 'tool.finished' && e.outcome === 'ok' && e.tool?.summary) {
      if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(e.tool.name)) continue;
      const id = fileId(e.agentId, e.tool.summary.replace(/\\/g, '/'));
      link(`agent:${e.agentId}`, id, 'made', true);
      if (e.taskId) link(id, `task:${e.taskId}`, 'made_for', true);
    }
  }
  // A finished task names its files itself.
  for (const t of Object.values(state.tasks)) {
    for (const f of t.files ?? []) {
      link(`agent:${t.assigneeId}`, fileId(t.assigneeId, f), 'made', true);
      link(fileId(t.assigneeId, f), `task:${t.id}`, 'made_for', true);
    }
  }
  // A file nobody is recorded as changing still belongs to the agent whose folder it is in.
  const madeBySomeone = new Set<string>();
  for (const l of links.values()) if (l.kind === 'made') madeBySomeone.add(l.to);
  for (const f of src.files) {
    const id = fileId(f.agentId, f.path);
    if (!madeBySomeone.has(id)) link(`agent:${f.agentId}`, id, 'made', false);
  }

  for (const l of links.values()) {
    const a = nodes.get(l.from);
    const b = nodes.get(l.to);
    if (a) a.links += 1;
    if (b) b.links += 1;
  }

  // Too big to draw or to read: the pieces inside files go first, then whatever is least connected.
  let kept = [...nodes.values()];
  let leftOut = 0;
  if (kept.length > MAP_MAX) {
    const rank = (n: MapNode) => (n.kind === 'piece' ? 0 : n.kind === 'file' || n.kind === 'note' ? 1 : 2);
    const sorted = [...kept].sort(
      (a, b) => rank(b) - rank(a) || b.links - a.links || a.id.localeCompare(b.id),
    );
    kept = sorted.slice(0, MAP_MAX);
    leftOut = sorted.length - kept.length;
  }
  const ids = new Set(kept.map((n) => n.id));
  return {
    nodes: kept.sort((a, b) => a.id.localeCompare(b.id)),
    links: [...links.values()].filter((l) => ids.has(l.from) && ids.has(l.to)),
    builtAt: src.now ?? Date.now(),
    leftOut,
  };
}
