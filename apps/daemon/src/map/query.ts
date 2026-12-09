import type { CompanyMap, MapLink, MapLinkKind, MapNode } from '@offivelle/protocol';

/**
 * Questions to the Map, answered as short text an agent can read in one go instead of opening
 * files: where something is, what it is connected to, how two things hang together, and what
 * there is at all. Every answer has a size limit, so asking costs little.
 */

/** About four letters to a token: answers stay near this many tokens. */
const BUDGET = 1200 * 4;

const KIND_WORD: Record<MapNode['kind'], string> = {
  agent: 'person',
  department: 'department',
  task: 'task',
  note: 'note',
  file: 'file',
  piece: 'piece of a file',
  app: 'app',
};
/** How a link reads from its start, and from its end. */
const LINK_WORDS: Record<MapLinkKind, [string, string]> = {
  works_in: ['works in', 'has on its team'],
  does: ['is doing', 'is done by'],
  asked_for: ['asked for', 'was asked for by'],
  made: ['made or changed', 'was made or changed by'],
  made_for: ['was made for', 'produced'],
  links_to: ['links to', 'is linked from'],
  uses: ['uses', 'is used by'],
  has: ['contains', 'is part of'],
  may_use: ['may use', 'can be used by'],
};

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const line = (n: MapNode) => `${n.label} (${KIND_WORD[n.kind]}${n.about ? `, ${n.about}` : ''}) [${n.id}]`;
const cut = (text: string, budget = BUDGET) =>
  text.length <= budget ? text : `${text.slice(0, budget)}\n…(cut: ask for something narrower)`;

/** The things whose name or description matches, best first. */
export function findNodes(map: CompanyMap, query: string, limit = 12): MapNode[] {
  const want = words(query);
  if (want.length === 0) return [];
  const phrase = query.trim().toLowerCase();
  const scored: Array<{ n: MapNode; score: number }> = [];
  for (const n of map.nodes) {
    const label = n.label.toLowerCase();
    const rest = `${n.about ?? ''} ${n.id}`.toLowerCase();
    let score = 0;
    for (const w of want) {
      if (label === w) score += 6;
      else if (label.includes(w)) score += 3;
      else if (rest.includes(w)) score += 1;
      else {
        score = 0;
        break;
      }
    }
    if (score === 0) continue;
    // Called exactly that: it is what was meant.
    if (label === phrase) score += 10;
    scored.push({ n, score: score + Math.min(n.links, 20) / 10 });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.n.id.localeCompare(b.n.id))
    .slice(0, limit)
    .map((s) => s.n);
}

/** One thing by its id, its exact name, or the best match for the words. */
export function nodeFor(map: CompanyMap, what: string): MapNode | null {
  const exact =
    map.nodes.find((n) => n.id === what) ??
    map.nodes.find((n) => n.label.toLowerCase() === what.toLowerCase());
  return exact ?? findNodes(map, what, 1)[0] ?? null;
}

export function mapFind(map: CompanyMap, query: string): string {
  const hits = findNodes(map, query);
  if (hits.length === 0)
    return `Nothing on the map matches "${query}". Try other words, or map_overview to see what there is.`;
  return cut(
    `On the map for "${query}":\n${hits.map((n) => `- ${line(n)}`).join('\n')}\n\nmap_explain with one of the ids in [brackets] says what it is connected to.`,
  );
}

export function mapExplain(map: CompanyMap, what: string): string {
  const n = nodeFor(map, what);
  if (!n) return `Nothing on the map is called "${what}". Use map_find to search.`;
  const byId = new Map(map.nodes.map((x) => [x.id, x]));
  const groups = new Map<string, string[]>();
  const add = (phrase: string, other: MapNode | undefined, l: MapLink) => {
    if (!other) return;
    const list = groups.get(phrase) ?? [];
    list.push(`${line(other)}${l.sure ? '' : ' (a guess from the text)'}`);
    groups.set(phrase, list);
  };
  for (const l of map.links) {
    if (l.from === n.id) add(LINK_WORDS[l.kind][0], byId.get(l.to), l);
    else if (l.to === n.id) add(LINK_WORDS[l.kind][1], byId.get(l.from), l);
  }
  const parts = [`${line(n)} — part of "${n.group}".`];
  if (groups.size === 0) parts.push('It is not connected to anything on the map yet.');
  for (const [phrase, list] of groups) {
    const shown = list.slice(0, 15);
    parts.push(
      `It ${phrase}:\n${shown.map((x) => `- ${x}`).join('\n')}${list.length > shown.length ? `\n- …and ${list.length - shown.length} more` : ''}`,
    );
  }
  return cut(parts.join('\n\n'));
}

/** The shortest way from one thing to another along the links (either direction). */
export function mapPath(map: CompanyMap, from: string, to: string): string {
  const a = nodeFor(map, from);
  const b = nodeFor(map, to);
  if (!a || !b)
    return `Not on the map: ${!a ? `"${from}"` : ''}${!a && !b ? ' and ' : ''}${!b ? `"${to}"` : ''}. Use map_find to search.`;
  if (a.id === b.id) return `${line(a)} is the same thing.`;
  const next = new Map<string, Array<{ id: string; l: MapLink; forward: boolean }>>();
  for (const l of map.links) {
    (next.get(l.from) ?? next.set(l.from, []).get(l.from))?.push({ id: l.to, l, forward: true });
    (next.get(l.to) ?? next.set(l.to, []).get(l.to))?.push({ id: l.from, l, forward: false });
  }
  const came = new Map<string, { from: string; l: MapLink; forward: boolean }>();
  const queue = [a.id];
  const seen = new Set([a.id]);
  while (queue.length > 0 && !seen.has(b.id)) {
    const at = queue.shift() as string;
    for (const step of next.get(at) ?? []) {
      if (seen.has(step.id)) continue;
      seen.add(step.id);
      came.set(step.id, { from: at, l: step.l, forward: step.forward });
      queue.push(step.id);
    }
  }
  if (!seen.has(b.id)) return `${a.label} and ${b.label} are not connected on the map.`;
  const byId = new Map(map.nodes.map((x) => [x.id, x]));
  const steps: string[] = [];
  for (let at = b.id; at !== a.id; ) {
    const step = came.get(at) as { from: string; l: MapLink; forward: boolean };
    const phrase = LINK_WORDS[step.l.kind][step.forward ? 0 : 1];
    steps.unshift(
      `${byId.get(step.from)?.label} ${phrase} ${byId.get(at)?.label}${step.l.sure ? '' : ' (a guess)'}`,
    );
    at = step.from;
  }
  return cut(`From ${line(a)} to ${line(b)}:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
}

/** What there is: how much of each kind, the groups, and the most connected things in each. */
export function mapOverview(map: CompanyMap): string {
  if (map.nodes.length === 0) return 'The map is empty: nothing has been made or noted yet.';
  const counts = new Map<string, number>();
  for (const n of map.nodes) counts.set(n.kind, (counts.get(n.kind) ?? 0) + 1);
  const groups = new Map<string, MapNode[]>();
  for (const n of map.nodes) (groups.get(n.group) ?? groups.set(n.group, []).get(n.group))?.push(n);
  const parts = [
    `The map has ${[...counts].map(([k, c]) => `${c} ${KIND_WORD[k as MapNode['kind']]}${c === 1 ? '' : 's'}`).join(', ')} and ${map.links.length} links.${map.leftOut ? ` (${map.leftOut} small things are left out.)` : ''}`,
  ];
  const biggest = [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 12);
  for (const [name, list] of biggest) {
    const top = [...list].sort((a, b) => b.links - a.links || a.id.localeCompare(b.id)).slice(0, 5);
    parts.push(
      `"${name}" (${list.length}): ${top.map((n) => `${n.label} (${KIND_WORD[n.kind]})`).join(', ')}`,
    );
  }
  parts.push(
    'map_find searches by words; map_explain says what one thing is connected to; map_path shows how two things hang together.',
  );
  return cut(parts.join('\n'));
}
