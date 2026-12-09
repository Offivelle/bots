import type { CompanyMap, MapKind, MapLink, MapLinkKind, MapNode } from '@offivelle/protocol';
import { t } from '../../i18n/index.ts';

/**
 * What of the Map is drawn at one time. First the groups (a department, a memory folder, one
 * agent's files) as bubbles; inside a group, its things. Never so much that it can't be read.
 */

/** The most things drawn inside one group; the best connected come first. */
export const SHOWN_MAX = 90;

export const kindWord = (kind: MapKind): string =>
  ({
    agent: t('Person'),
    department: t('Department'),
    task: t('Task'),
    note: t('Note'),
    file: t('File'),
    piece: t('Part of a file'),
    app: t('App'),
  })[kind];

/** How a link reads from the thing it starts at, and from the thing it ends at. */
export const linkWords = (kind: MapLinkKind): [string, string] =>
  ({
    works_in: [t('Works in'), t('On its team')],
    does: [t('Is doing'), t('Done by')],
    asked_for: [t('Asked for'), t('Asked for by')],
    made: [t('Made or changed'), t('Made or changed by')],
    made_for: [t('Made for'), t('What came out of it')],
    links_to: [t('Links to'), t('Linked from')],
    uses: [t('Uses'), t('Used by')],
    has: [t('Contains'), t('Part of')],
    may_use: [t('May use'), t('Can be used by')],
  })[kind] as [string, string];

export interface Bubble {
  /** The group's name. */
  id: string;
  count: number;
  /** The kind most of its things are (for its colour). */
  kind: MapKind;
}

/** The groups, and how strongly each two are linked. */
export function groupsOf(
  map: CompanyMap,
  hidden: ReadonlySet<MapKind>,
): { bubbles: Bubble[]; ties: Array<{ from: string; to: string; weight: number }> } {
  const groupOf = new Map<string, string>();
  const kinds = new Map<string, Map<MapKind, number>>();
  for (const n of map.nodes) {
    if (hidden.has(n.kind)) continue;
    groupOf.set(n.id, n.group);
    // The parts inside files are only drawn once their file is picked: they don't make a group bigger.
    if (n.kind === 'piece') continue;
    const k = kinds.get(n.group) ?? new Map<MapKind, number>();
    k.set(n.kind, (k.get(n.kind) ?? 0) + 1);
    kinds.set(n.group, k);
  }
  const bubbles: Bubble[] = [...kinds]
    .map(([id, k]) => ({
      id,
      count: [...k.values()].reduce((a, b) => a + b, 0),
      kind: [...k].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ('file' as MapKind),
    }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  const ties = new Map<string, { from: string; to: string; weight: number }>();
  for (const l of map.links) {
    const a = groupOf.get(l.from);
    const b = groupOf.get(l.to);
    if (!a || !b || a === b) continue;
    const [from, to] = a < b ? [a, b] : [b, a];
    const key = `${from}\n${to}`;
    const tie = ties.get(key) ?? { from, to, weight: 0 };
    tie.weight += 1;
    ties.set(key, tie);
  }
  return { bubbles, ties: [...ties.values()] };
}

/**
 * Inside one group: its best connected things (and always the selected one), the links among
 * them, and how many more there are. The parts inside files only show for the file selected.
 */
export function insideGroup(
  map: CompanyMap,
  group: string,
  hidden: ReadonlySet<MapKind>,
  selected: string | null,
): { nodes: MapNode[]; links: MapLink[]; more: number } {
  const all = map.nodes.filter((n) => n.group === group && !hidden.has(n.kind));
  const parentOf = new Map<string, string>();
  for (const l of map.links) if (l.kind === 'has') parentOf.set(l.to, l.from);
  const open = selected ? (parentOf.get(selected) ?? selected) : null;
  const wanted = all.filter((n) => n.kind !== 'piece' || parentOf.get(n.id) === open);
  const ranked = [...wanted].sort(
    (a, b) =>
      Number(b.id === selected) - Number(a.id === selected) || b.links - a.links || a.id.localeCompare(b.id),
  );
  const nodes = ranked.slice(0, SHOWN_MAX);
  const ids = new Set(nodes.map((n) => n.id));
  return {
    nodes,
    links: map.links.filter((l) => ids.has(l.from) && ids.has(l.to)),
    more: wanted.length - nodes.length,
  };
}

export interface Neighbour {
  phrase: string;
  node: MapNode;
  sure: boolean;
}

/** What one thing is connected to, in words, for its card. */
export function neighbours(map: CompanyMap, id: string): Neighbour[] {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const out: Neighbour[] = [];
  for (const l of map.links) {
    const other = l.from === id ? byId.get(l.to) : l.to === id ? byId.get(l.from) : undefined;
    if (!other) continue;
    out.push({ phrase: linkWords(l.kind)[l.from === id ? 0 : 1], node: other, sure: l.sure });
  }
  return out.sort((a, b) => a.phrase.localeCompare(b.phrase) || b.node.links - a.node.links);
}

/** Things whose name contains the words, best connected first. */
export function searchMap(map: CompanyMap, query: string, limit = 12): MapNode[] {
  const want = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (want.length === 0) return [];
  return map.nodes
    .filter((n) => {
      const text = `${n.label} ${n.about ?? ''}`.toLowerCase();
      return want.every((w) => text.includes(w));
    })
    .sort((a, b) => b.links - a.links || a.label.localeCompare(b.label))
    .slice(0, limit);
}
