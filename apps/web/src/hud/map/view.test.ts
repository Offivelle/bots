import type { CompanyMap, MapKind } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { groupsOf, insideGroup, neighbours, SHOWN_MAX, searchMap } from './view.ts';

const n = (id: string, kind: MapKind, label: string, group: string, links = 1, about?: string) => ({
  id,
  kind,
  label,
  group,
  links,
  ...(about ? { about } : {}),
});
const map: CompanyMap = {
  builtAt: 0,
  leftOut: 0,
  nodes: [
    n('agent:sam', 'agent', 'Sam', 'Engineering', 5, 'Software Engineer'),
    n('task:t1', 'task', 'Build the shop page', 'Engineering', 3),
    n('file:sam/site/index.html', 'file', 'index.html', 'Sam’s files', 4),
    n('file:sam/site/style.css', 'file', 'style.css', 'Sam’s files', 2),
    n('piece:sam/site/index.html#Fresh coffee', 'piece', 'Fresh coffee', 'Sam’s files', 1),
    n('note:Memory/Prices.md', 'note', 'Prices', 'Memory', 0),
  ],
  links: [
    { from: 'agent:sam', to: 'task:t1', kind: 'does', sure: true },
    { from: 'agent:sam', to: 'file:sam/site/index.html', kind: 'made', sure: true },
    { from: 'agent:sam', to: 'file:sam/site/style.css', kind: 'made', sure: false },
    { from: 'file:sam/site/index.html', to: 'file:sam/site/style.css', kind: 'uses', sure: true },
    { from: 'file:sam/site/index.html', to: 'task:t1', kind: 'made_for', sure: true },
    {
      from: 'file:sam/site/index.html',
      to: 'piece:sam/site/index.html#Fresh coffee',
      kind: 'has',
      sure: false,
    },
  ],
};
const none = new Set<MapKind>();

describe('what of the map is drawn', () => {
  it('shows the groups first, with how strongly they are tied', () => {
    const { bubbles, ties } = groupsOf(map, none);
    expect(bubbles).toEqual([
      { id: 'Engineering', count: 2, kind: 'agent' },
      { id: 'Sam’s files', count: 2, kind: 'file' },
      { id: 'Memory', count: 1, kind: 'note' },
    ]);
    // Sam made two files, and one file was made for the task: three ties between the two groups.
    expect(ties).toEqual([{ from: 'Engineering', to: 'Sam’s files', weight: 3 }]);
    // Hiding a kind takes it out of the counts, and a group with nothing left disappears.
    expect(groupsOf(map, new Set<MapKind>(['note', 'piece'])).bubbles.map((b) => [b.id, b.count])).toEqual([
      ['Engineering', 2],
      ['Sam’s files', 2],
    ]);
  });

  it('inside a group shows its things, and a file’s parts only when that file is picked', () => {
    const closed = insideGroup(map, 'Sam’s files', none, null);
    expect(closed.nodes.map((x) => x.label)).toEqual(['index.html', 'style.css']);
    expect(closed.links.map((l) => l.kind)).toEqual(['uses']);
    const open = insideGroup(map, 'Sam’s files', none, 'file:sam/site/index.html');
    expect(open.nodes.map((x) => x.label)).toEqual(['index.html', 'style.css', 'Fresh coffee']);
    // Picking the part keeps its file's parts open.
    expect(
      insideGroup(map, 'Sam’s files', none, 'piece:sam/site/index.html#Fresh coffee').nodes.map(
        (x) => x.label,
      ),
    ).toContain('Fresh coffee');
  });

  it('never draws more than can be read, and says how many are left', () => {
    const many: CompanyMap = {
      ...map,
      nodes: Array.from({ length: 200 }, (_, i) => n(`file:sam/f${i}`, 'file', `f${i}`, 'Sam’s files', i)),
      links: [],
    };
    const shown = insideGroup(many, 'Sam’s files', none, 'file:sam/f0');
    expect(shown.nodes).toHaveLength(SHOWN_MAX);
    expect(shown.more).toBe(200 - SHOWN_MAX);
    // The best connected, and always the one that is picked.
    expect(shown.nodes[0]?.id).toBe('file:sam/f0');
    expect(shown.nodes[1]?.id).toBe('file:sam/f199');
  });

  it('says in words what a thing is connected to, and what is only a guess', () => {
    expect(neighbours(map, 'file:sam/site/index.html').map((x) => [x.phrase, x.node.label, x.sure])).toEqual([
      ['Contains', 'Fresh coffee', false],
      ['Made for', 'Build the shop page', true],
      ['Made or changed by', 'Sam', true],
      ['Uses', 'style.css', true],
    ]);
    expect(neighbours(map, 'file:sam/site/style.css').map((x) => [x.phrase, x.sure])).toEqual([
      ['Made or changed by', false],
      ['Used by', true],
    ]);
    expect(neighbours(map, 'note:Memory/Prices.md')).toEqual([]);
  });

  it('finds things by name or description', () => {
    expect(searchMap(map, 'engineer').map((x) => x.label)).toEqual(['Sam']);
    expect(searchMap(map, 'shop PAGE').map((x) => x.label)).toEqual(['Build the shop page']);
    expect(searchMap(map, '.').map((x) => x.label)).toEqual(['index.html', 'style.css']);
    expect(searchMap(map, 'zebra')).toEqual([]);
    expect(searchMap(map, '  ')).toEqual([]);
  });
});
