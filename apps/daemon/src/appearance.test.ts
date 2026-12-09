import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  APPEARANCE_CATALOG,
  characterAppearance,
  initialAppearance,
  ownsItem,
  PURL,
  roomAppearance,
  rosterSkin,
  THREAD_COLLECTION,
  THREAD_ROOM_ITEMS,
  THREAD_ROSTER,
  THREAD_STUDIO,
  THREAD_WALLS,
} from '@offivelle/protocol';
import { initialWorldState, migrateState, reduce } from '@offivelle/world-core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { changeAppearance } from './appearance.ts';
import { createAgent, seedCompany, updateAgent } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';

let dir: string;
let log: EventLog;
let hub: Hub;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mw-appearance-'));
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
});
afterEach(() => {
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
});
it('starts realistic and migrates snapshots without altering company data', () => {
  const old = { ...initialWorldState() };
  delete (old as Partial<typeof old>).appearance;
  expect(migrateState(old).appearance).toEqual(initialAppearance());
  expect(roomAppearance(log.state.appearance, 'ceo')).toBe('realistic');
});
it('rejects unowned equip, legacy edits and hiring before writing any event', () => {
  const seq = log.seq;
  expect(() => changeAppearance(log, hub, { action: 'skin', itemId: PURL, agentId: 'ceo' })).toThrow('own');
  expect(() => changeAppearance(log, hub, { action: 'room', itemId: THREAD_STUDIO, roomId: 'ceo' })).toThrow(
    'own',
  );
  expect(() => updateAgent(log, hub, 'ceo', { appearance: PURL })).toThrow('collection');
  expect(() =>
    createAgent(log, hub, {
      name: 'Pilot',
      departmentId: 'engineering',
      role: 'Engineer',
      provider: 'claude',
      appearance: PURL,
    }),
  ).toThrow('collection');
  expect(log.seq).toBe(seq);
});
it('acquires a bundle once and equips it atomically without changing simulation data', () => {
  const company = structuredClone(log.state.company);
  const depts = structuredClone(log.state.departments);
  const agent = { ...log.state.agents.ceo };
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  const seq = log.seq;
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  expect(log.seq).toBe(seq);
  expect(log.state.appearance.owned).toEqual([THREAD_COLLECTION]);
  for (const id of [PURL, THREAD_WALLS, THREAD_STUDIO]) expect(ownsItem(log.state.appearance, id)).toBe(true);
  expect(() =>
    changeAppearance(log, hub, { action: 'collection', agentId: 'ceo', roomId: 'annex-legal' }),
  ).toThrow('original look');
  expect(log.seq).toBe(seq);
  changeAppearance(log, hub, { action: 'collection', agentId: 'ceo', roomId: 'ceo' });
  expect(log.seq).toBe(seq + 1);
  expect(log.state.agents.ceo).toEqual({ ...agent, appearance: PURL });
  expect(log.state.company).toEqual(company);
  expect(log.state.departments).toEqual(depts);
  expect(roomAppearance(log.state.appearance, 'ceo')).toBe(THREAD_STUDIO);
  expect(roomAppearance(log.state.appearance, 'engineering')).toBe('realistic');
});
it('preserves ownership, equipped items and defaults through restart and event replay', () => {
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  changeAppearance(log, hub, { action: 'collection', agentId: 'ceo', roomId: 'ceo' });
  changeAppearance(log, hub, { action: 'defaults', character: PURL, office: THREAD_STUDIO });
  const state = log.state;
  const replay = log.since(0, 5000).reduce(reduce, initialWorldState());
  expect(replay.appearance).toEqual(state.appearance);
  expect(replay.agents.ceo?.appearance).toBe(PURL);
  log.close();
  log = new EventLog(join(dir, 'world.db'));
  expect(log.state.appearance).toEqual(state.appearance);
  changeAppearance(log, hub, { action: 'room', itemId: 'realistic', roomId: 'ceo' });
  changeAppearance(log, hub, { action: 'skin', itemId: 'realistic', agentId: 'ceo' });
  expect(roomAppearance(log.state.appearance, 'ceo')).toBe('realistic');
  expect(log.state.agents.ceo?.appearance).toBe('realistic');
  expect(ownsItem(log.state.appearance, PURL)).toBe(true);
});
it('rejects unknown items, wrong item slots, missing characters and unowned defaults', () => {
  expect(() => changeAppearance(log, hub, { action: 'acquire', itemId: 'fake' })).toThrow('Unknown');
  expect(() =>
    changeAppearance(log, hub, { action: 'defaults', character: PURL, office: 'realistic' }),
  ).toThrow('own');
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  expect(() => changeAppearance(log, hub, { action: 'skin', itemId: THREAD_WALLS, agentId: 'ceo' })).toThrow(
    'slot',
  );
  expect(() => changeAppearance(log, hub, { action: 'skin', itemId: PURL, agentId: 'fake' })).toThrow(
    'character',
  );
});

const departments = (
  JSON.parse(readFileSync(join(import.meta.dirname, '../../../world/catalog.json'), 'utf8')) as {
    departments: Array<{ id: string }>;
  }
).departments.map((d) => d.id);
const BASE_ROOMS = [
  'engineering',
  'lab',
  'research',
  'meeting',
  'marketing',
  'break',
  'lobby',
  'ceo',
  'sales',
];

it('has one original character per department and both scopes for every original room', () => {
  expect(new Set(APPEARANCE_CATALOG.map((i) => i.id)).size).toBe(APPEARANCE_CATALOG.length);
  expect(THREAD_ROSTER.map((s) => s.departmentId).sort()).toEqual([...departments].sort());
  for (const room of BASE_ROOMS)
    for (const kind of ['walls', 'environment'])
      expect(
        THREAD_ROOM_ITEMS.filter((i) => i.kind === kind && i.roomIds?.includes(room)),
        `${kind} for ${room}`,
      ).toHaveLength(1);
  expect(APPEARANCE_CATALOG.every((i) => i.priceCents === 0)).toBe(true);
  // An older pilot purchase (the bundle) also grants everything added to it later.
  const pilot = { ...initialAppearance(), owned: [THREAD_COLLECTION, PURL, THREAD_WALLS, THREAD_STUDIO] };
  expect(ownsItem(pilot, 'CommonThread_Rivet')).toBe(true);
  expect(ownsItem(initialAppearance(), 'CommonThread_Rivet')).toBe(false);
});

it('fits room themes only to the rooms they were measured for', () => {
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  const seq = log.seq;
  expect(() =>
    changeAppearance(log, hub, { action: 'room', itemId: 'thread-moss-library', roomId: 'engineering' }),
  ).toThrow('another room');
  expect(log.seq).toBe(seq);
  changeAppearance(log, hub, { action: 'room', itemId: 'thread-felt-walls', roomId: 'lab' });
  changeAppearance(log, hub, { action: 'room', itemId: 'thread-moss-library', roomId: 'research' });
  expect(roomAppearance(log.state.appearance, 'lab')).toBe('thread-felt-walls');
  expect(roomAppearance(log.state.appearance, 'research')).toBe('thread-moss-library');
  expect(roomAppearance(log.state.appearance, 'engineering')).toBe('realistic');
});

it('remembers the realistic person under a collection skin and restores them', () => {
  const rivet = 'CommonThread_Rivet';
  const ada = createAgent(log, hub, {
    name: 'Ada',
    departmentId: 'engineering',
    role: 'Engineer',
    provider: 'claude',
    appearance: 'Business_Female_03',
  }).id;
  expect(() => updateAgent(log, hub, ada, { appearance: rivet })).toThrow('collection');
  expect(() => updateAgent(log, hub, ada, { appearance: 'CommonThread_Nobody' })).toThrow('Unknown');
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  changeAppearance(log, hub, { action: 'skin', itemId: rivet, agentId: ada });
  expect(log.state.agents[ada]?.appearance).toBe(rivet);
  changeAppearance(log, hub, { action: 'skin', itemId: 'CommonThread_Fenn', agentId: ada });
  changeAppearance(log, hub, { action: 'skin', itemId: 'realistic', agentId: ada });
  expect(log.state.agents[ada]?.appearance).toBe('Business_Female_03');
  expect(log.state.appearance.previous[ada]).toBeUndefined();
});

it("dresses the whole company in one event and undoes it, keeping everyone's own look", () => {
  const ids = ['engineering', 'research', 'sales'].map(
    (departmentId, i) =>
      createAgent(log, hub, {
        name: `Agent ${i}`,
        departmentId,
        role: 'Specialist',
        provider: 'claude',
        appearance: `Business_Male_0${i + 1}`,
      }).id,
  );
  const company = structuredClone(log.state.company);
  expect(() => changeAppearance(log, hub, { action: 'company', look: 'collection' })).toThrow('own');
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  changeAppearance(log, hub, { action: 'room', itemId: THREAD_WALLS, roomId: 'ceo' });
  const seq = log.seq;
  changeAppearance(log, hub, { action: 'company', look: 'collection' });
  expect(log.seq).toBe(seq + 1);
  expect(ids.map((id) => log.state.agents[id]?.appearance)).toEqual([
    'CommonThread_Rivet',
    'CommonThread_Orin',
    'CommonThread_Fenn',
  ]);
  expect(log.state.agents.ceo?.appearance).toBe(PURL);
  for (const room of BASE_ROOMS)
    expect(THREAD_ROOM_ITEMS.find((i) => i.id === roomAppearance(log.state.appearance, room))?.kind).toBe(
      'environment',
    );
  expect(log.state.company).toEqual(company);
  changeAppearance(log, hub, { action: 'company', look: 'realistic' });
  expect(ids.map((id) => log.state.agents[id]?.appearance)).toEqual([
    'Business_Male_01',
    'Business_Male_02',
    'Business_Male_03',
  ]);
  for (const room of BASE_ROOMS) expect(roomAppearance(log.state.appearance, room)).toBe('realistic');
  const replay = log.since(0, 5000).reduce(reduce, initialWorldState());
  expect(replay.agents).toEqual(log.state.agents);
});

it('can make the collection the default: each room and new agent gets its own pick', () => {
  changeAppearance(log, hub, { action: 'acquire', itemId: THREAD_COLLECTION });
  changeAppearance(log, hub, { action: 'defaults', character: THREAD_COLLECTION, office: THREAD_COLLECTION });
  const state = log.state.appearance;
  expect(roomAppearance(state, 'research')).toBe('thread-moss-library');
  expect(roomAppearance(state, 'lobby')).toBe('thread-commons');
  expect(roomAppearance(state, 'annex-legal')).toBe('realistic');
  expect(characterAppearance(state, { departmentId: 'data' })).toBe('CommonThread_Lilt');
  expect(characterAppearance(state, { departmentId: 'data', appearance: 'Business_Female_02' })).toBe(
    'Business_Female_02',
  );
  expect(characterAppearance(initialAppearance(), { appearance: 'CommonThread_Lilt' })).toBeUndefined();
  expect(rosterSkin('a-new-department')).toBe(PURL);
});
