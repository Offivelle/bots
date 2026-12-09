import type { AgentEvent, WorldState } from '@offivelle/protocol';
import { initialWorldState } from '@offivelle/world-core';
import { describe, expect, it } from 'vitest';
import { buildMap, filePieces, fileUses, MAP_MAX, wikiLinks } from './build.ts';
import { findNodes, mapExplain, mapFind, mapOverview, mapPath } from './query.ts';

function company(): WorldState {
  const state = initialWorldState();
  const agent = (id: string, name: string, role: string, departmentId: string) =>
    ({
      id,
      name,
      role,
      kind: 'managed',
      provider: 'claude',
      departmentId,
      homeRoomId: departmentId,
      deskSlotId: `${id}-desk`,
      status: 'idle',
      activity: 'idle',
      lastEventAt: 0,
    }) as WorldState['agents'][string];
  return {
    ...state,
    departments: {
      executive: { id: 'executive', name: 'Executive Office' } as WorldState['departments'][string],
      engineering: { id: 'engineering', name: 'Engineering' } as WorldState['departments'][string],
    },
    agents: {
      ceo: agent('ceo', 'Ava', 'Chief Executive Officer', 'executive'),
      sam: agent('sam', 'Sam', 'Software Engineer', 'engineering'),
    },
    tasks: {
      t1: {
        id: 't1',
        title: 'Build the shop page',
        assigneeId: 'sam',
        createdBy: 'ceo',
        status: 'done',
        createdAt: 1,
        updatedAt: 2,
        files: ['site/index.html'],
      },
    },
  };
}
const ev = (e: Partial<AgentEvent>): AgentEvent =>
  ({
    v: 1,
    id: 'e',
    seq: 1,
    ts: 1,
    source: 'claude_stream',
    kind: 'tool.finished',
    agentId: 'sam',
    ...e,
  }) as AgentEvent;
const sources = () => ({
  state: company(),
  notes: [
    {
      path: 'Memory/Brand voice.md',
      text: 'Warm and plain. See [[Memory/Prices]] and [[Shop page|the page]].',
    },
    { path: 'Memory/Prices.md', text: 'House Blend 12. [[Nothing here]]' },
    { path: 'Deliverables/Shop page.md', text: 'Made by Sam. [[Brand voice#tone]]' },
  ],
  files: [
    {
      agentId: 'sam',
      path: 'site/index.html',
      text: '<link rel="stylesheet" href="style.css"><h1>Fresh coffee</h1><script src="./app.js"></script><a href="https://example.com">x</a>',
    },
    { agentId: 'sam', path: 'site/style.css', text: 'h1 { color: brown }' },
    {
      agentId: 'sam',
      path: 'site/app.js',
      text: "import { price } from './lib/prices';\nexport function show() {}\nclass Cart {}",
    },
    { agentId: 'sam', path: 'site/lib/prices.ts', text: 'export const price = 12;' },
    { agentId: 'sam', path: 'logo.png' },
  ],
  events: [
    ev({ outcome: 'ok', taskId: 't1', tool: { name: 'Write', summary: 'site/style.css' } }),
    ev({ outcome: 'error', tool: { name: 'Write', summary: 'site/broken.css' } }),
    ev({ outcome: 'ok', tool: { name: 'Read', summary: 'logo.png' } }),
  ],
  now: 1000,
});

describe('reading links out of text', () => {
  it('finds note links, with or without another name or a part', () => {
    expect(wikiLinks('[[A]] and [[B|shown]] and [[C#part]] and [[ ]] and [[A]]')).toEqual(['A', 'B', 'C']);
  });
  it('finds what a file pulls in from files beside it, not from the internet', () => {
    expect(
      fileUses('a.html', '<script src="app.js"></script><img src="https://x.y/z.png"><a href="#top">'),
    ).toEqual(['app.js']);
    expect(
      fileUses('a.ts', "import x from './x';\nimport y from 'react';\nconst z = await import('../z.js');"),
    ).toEqual(['./x', '../z.js']);
    expect(fileUses('a.css', "@import 'base.css'; .a { background: url(img/bg.png) }")).toEqual([
      'base.css',
      'img/bg.png',
    ]);
    expect(fileUses('pkg/a.py', 'from .helpers import x\nfrom ..core.db import y\nimport os')).toEqual([
      './helpers',
      '../core/db',
    ]);
  });
  it('finds the named pieces of a file by their spelling', () => {
    expect(
      filePieces(
        'a.ts',
        'export async function load() {}\nclass Cart {}\nexport const TAX = 1;\n  function inner() {}',
      ),
    ).toEqual(['load', 'Cart', 'TAX']);
    expect(filePieces('a.py', 'def run():\n  pass\nclass Shop:\n  def inner(self): pass')).toEqual([
      'run',
      'Shop',
    ]);
    expect(filePieces('a.html', '<h1 class="x">Fresh <em>coffee</em></h1><h3>small</h3>')).toEqual([
      'Fresh coffee',
    ]);
    expect(filePieces('a.md', '# Plan\ntext\n## Steps\n### too deep')).toEqual(['Plan', 'Steps']);
    expect(filePieces('a.png', 'binary')).toEqual([]);
  });
});

describe('building the Map', () => {
  const map = buildMap(sources());
  const has = (from: string, kind: string, to: string) =>
    map.links.find((l) => l.from === from && l.kind === kind && l.to === to);

  it('holds the company, its memory and what the agents made, each once', () => {
    const ids = map.nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        'department:engineering',
        'agent:sam',
        'task:t1',
        'note:Memory/Brand voice.md',
        'file:sam/site/index.html',
        'piece:sam/site/app.js#show',
        'piece:sam/site/index.html#Fresh coffee',
      ]),
    );
    expect(map.nodes.find((n) => n.id === 'file:sam/site/app.js')).toMatchObject({
      label: 'app.js',
      about: 'Sam · site',
      group: 'Sam’s files',
    });
    expect(map.builtAt).toBe(1000);
    expect(map.leftOut).toBe(0);
  });

  it('links them by what the records say, and marks what it only worked out', () => {
    expect(has('agent:sam', 'works_in', 'department:engineering')?.sure).toBe(true);
    expect(has('agent:sam', 'does', 'task:t1')?.sure).toBe(true);
    expect(has('agent:ceo', 'asked_for', 'task:t1')?.sure).toBe(true);
    // Notes: by full path, by bare name, with a part; a link to nothing is no link.
    expect(has('note:Memory/Brand voice.md', 'links_to', 'note:Memory/Prices.md')).toBeTruthy();
    expect(has('note:Memory/Brand voice.md', 'links_to', 'note:Deliverables/Shop page.md')).toBeTruthy();
    expect(has('note:Deliverables/Shop page.md', 'links_to', 'note:Memory/Brand voice.md')).toBeTruthy();
    expect(map.links.filter((l) => l.from === 'note:Memory/Prices.md')).toEqual([]);
    // Files: what a page pulls in, with the ending a program would add.
    expect(has('file:sam/site/index.html', 'uses', 'file:sam/site/style.css')?.sure).toBe(true);
    expect(has('file:sam/site/index.html', 'uses', 'file:sam/site/app.js')).toBeTruthy();
    expect(has('file:sam/site/app.js', 'uses', 'file:sam/site/lib/prices.ts')).toBeTruthy();
    // Who made what for which task: from the steps and from the finished task.
    expect(has('agent:sam', 'made', 'file:sam/site/style.css')?.sure).toBe(true);
    expect(has('file:sam/site/style.css', 'made_for', 'task:t1')).toBeTruthy();
    expect(has('file:sam/site/index.html', 'made_for', 'task:t1')).toBeTruthy();
    // Worked out, not recorded: a file nobody is seen changing, and the pieces inside files.
    expect(has('agent:sam', 'made', 'file:sam/logo.png')?.sure).toBe(false);
    expect(has('file:sam/site/app.js', 'has', 'piece:sam/site/app.js#Cart')?.sure).toBe(false);
    // A failed step made nothing.
    expect(map.nodes.find((n) => n.id.includes('broken'))).toBeUndefined();
    // Every node knows how connected it is.
    expect(map.nodes.find((n) => n.id === 'agent:sam')?.links).toBeGreaterThanOrEqual(7);
  });

  it('stays a size that can be drawn: the pieces inside files go first', () => {
    const big = sources();
    big.files = Array.from({ length: 400 }, (_, n) => ({
      agentId: 'sam',
      path: `src/file${n}.ts`,
      text: Array.from({ length: 5 }, (_, k) => `export function f${n}_${k}() {}`).join('\n'),
    }));
    const cut = buildMap(big);
    expect(cut.nodes).toHaveLength(MAP_MAX);
    expect(cut.leftOut).toBeGreaterThan(0);
    // Every file, person and note is still there; only pieces were dropped, and no link dangles.
    expect(cut.nodes.filter((n) => n.kind === 'file')).toHaveLength(400);
    expect(cut.nodes.find((n) => n.id === 'agent:sam')).toBeTruthy();
    const ids = new Set(cut.nodes.map((n) => n.id));
    expect(cut.links.every((l) => ids.has(l.from) && ids.has(l.to))).toBe(true);
  });
});

describe('asking the Map', () => {
  const map = buildMap(sources());

  it('finds things by words, best match first', () => {
    // Names first, then what only mentions it (a piece inside prices.ts).
    expect(findNodes(map, 'prices').map((n) => n.id)).toEqual([
      'note:Memory/Prices.md',
      'file:sam/site/lib/prices.ts',
      'piece:sam/site/lib/prices.ts#price',
    ]);
    expect(findNodes(map, 'shop page')[0]?.id).toBe('note:Deliverables/Shop page.md');
    expect(findNodes(map, 'zebra')).toEqual([]);
    expect(findNodes(map, '   ')).toEqual([]);
    expect(mapFind(map, 'app.js')).toContain('app.js (file, Sam · site) [file:sam/site/app.js]');
    expect(mapFind(map, 'zebra')).toContain('Nothing on the map matches');
  });

  it('explains one thing by what it is connected to, saying what is a guess', () => {
    const text = mapExplain(map, 'app.js');
    expect(text).toContain('app.js (file, Sam · site) [file:sam/site/app.js] — part of "Sam’s files".');
    expect(text).toContain('It uses:\n- prices.ts (file, Sam · site/lib)');
    expect(text).toContain('It is used by:\n- index.html');
    expect(text).toContain(
      'It contains:\n- show (piece of a file, app.js) [piece:sam/site/app.js#show] (a guess from the text)',
    );
    expect(mapExplain(map, 'file:sam/site/style.css')).toContain(
      'It was made for:\n- Build the shop page (task, done)',
    );
    expect(mapExplain(map, 'zebra')).toContain('Nothing on the map is called');
  });

  it('shows how two things hang together', () => {
    expect(mapPath(map, 'Ava', 'style.css')).toBe(
      [
        'From Ava (person, Chief Executive Officer) [agent:ceo] to style.css (file, Sam · site) [file:sam/site/style.css]:',
        '1. Ava asked for Build the shop page',
        '2. Build the shop page produced style.css',
      ].join('\n'),
    );
    expect(mapPath(map, 'Sam', 'Sam')).toContain('is the same thing');
    expect(mapPath(map, 'Prices', 'Sam')).toContain('are not connected');
    expect(mapPath(map, 'zebra', 'Sam')).toContain('Not on the map: "zebra"');
  });

  it('gives an overview, and every answer stays short', () => {
    const text = mapOverview(map);
    expect(text).toContain('2 persons');
    expect(text).toContain('"Sam’s files"');
    expect(
      mapOverview(buildMap({ ...sources(), state: initialWorldState(), notes: [], files: [], events: [] })),
    ).toContain('The map is empty');
    const big = sources();
    big.notes = Array.from({ length: 900 }, (_, n) => ({
      path: `Memory/Long note number ${n} about coffee.md`,
      text: '[[Prices]]',
    }));
    big.notes.push({ path: 'Memory/Prices.md', text: '' });
    expect(mapExplain(buildMap(big), 'note:Memory/Prices.md').length).toBeLessThan(5200);
  });
});
