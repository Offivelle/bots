import type { AgentEvent, AgentState } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { annexRoom, freeDesk, slugify, uniqueId } from './company.ts';
import { initialWorldState, migrateState, reduce } from './reducer.ts';

const plan = { size: { w: 48, d: 26 }, corridor: { z0: 11, z1: 14 } };

describe('company helpers', () => {
  it('slugifies names into ids', () => {
    expect(slugify('Legal & Compliance')).toBe('legal-compliance');
    expect(slugify('  Café Ops ')).toBe('cafe-ops');
    expect(slugify('!!!')).toBe('dept');
  });

  it('finds the first free id', () => {
    const taken = new Set(['legal', 'legal-2']);
    expect(uniqueId('legal', (x) => taken.has(x))).toBe('legal-3');
    expect(uniqueId('finance', (x) => taken.has(x))).toBe('finance');
  });

  it('grows the building west, alternating north and south of the corridor', () => {
    const a = annexRoom(0, 'legal', 'Legal', '#123456', plan);
    const b = annexRoom(1, 'finance', 'Finance', '#123456', plan);
    const c = annexRoom(2, 'design', 'Design', '#123456', plan);
    expect(a.rect).toEqual({ x: -12, z: 0, w: 12, d: 11 });
    expect(b.rect).toEqual({ x: -12, z: 14, w: 12, d: 12 });
    expect(c.rect).toEqual({ x: -24, z: 0, w: 12, d: 11 });
    expect(a.doors[0]?.side).toBe('south');
    expect(b.doors[0]?.side).toBe('north');
    expect(a.slots).toHaveLength(6);
    // every desk is inside its room
    for (const s of [...a.slots, ...b.slots]) {
      const r = s.id.startsWith('legal') ? a.rect : b.rect;
      expect(s.x).toBeGreaterThan(r.x);
      expect(s.x).toBeLessThan(r.x + r.w);
      expect(s.z).toBeGreaterThan(r.z);
      expect(s.z).toBeLessThan(r.z + r.d);
    }
  });

  it('assigns the first desk nobody uses', () => {
    const room = annexRoom(0, 'legal', 'Legal', '#123456', plan);
    const agents = { x: { deskSlotId: 'legal-1' } as AgentState };
    expect(freeDesk(room, agents)?.id).toBe('legal-2');
  });
});

describe('world.changed', () => {
  const ev = (seq: number, change: unknown): AgentEvent => ({
    v: 1,
    id: `w${seq}`,
    seq,
    ts: seq,
    source: 'daemon',
    kind: 'world.changed',
    agentId: 'system',
    data: { change },
  });

  it('adds departments and rooms without creating a "system" agent', () => {
    const room = annexRoom(0, 'legal', 'Legal', '#123456', plan);
    let s = initialWorldState();
    s = reduce(s, ev(1, { op: 'room.upsert', room }));
    s = reduce(
      s,
      ev(2, {
        op: 'department.upsert',
        department: { id: 'legal', name: 'Legal', kind: 'team', accent: '#123456', roomId: 'legal' },
      }),
    );
    expect(s.customRooms.legal?.name).toBe('Legal');
    expect(s.departments.legal?.roomId).toBe('legal');
    expect(s.agents.system).toBeUndefined();
    s = reduce(s, ev(3, { op: 'room.remove', roomId: 'legal' }));
    expect(s.customRooms.legal).toBeUndefined();
  });

  it('ignores malformed changes', () => {
    const s = reduce(initialWorldState(), ev(1, { op: 'room.upsert', room: { id: 'x' } }));
    expect(s.customRooms).toEqual({});
    expect(s.seq).toBe(1);
  });

  it('migrates snapshots written before departments existed', () => {
    const old = {
      v: 1 as const,
      seq: 5,
      lastEventAt: 1,
      agents: {},
      killswitch: false,
      totals: { costUsd: 0, tools: 0 },
    };
    const s = migrateState(old);
    expect(s.departments).toEqual({});
    expect(s.customRooms).toEqual({});
    expect(s.seq).toBe(5);
  });
});
