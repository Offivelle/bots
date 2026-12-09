import type { AgentState, Floorplan, Room, Slot } from '@offivelle/protocol';

const ANNEX_WIDTH = 12;
const ACCENTS = ['#6d8fb3', '#b0766a', '#8a9a5b', '#9a7bb0', '#4f8f8b', '#c08a3e', '#7a7f9a', '#a35d6a'];

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 40) || 'dept'
  );
}

/** Returns `base`, or `base-2`, `base-3`… — the first id not in `taken`. */
export function uniqueId(base: string, taken: (id: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
}

export function defaultAccent(index: number): string {
  return ACCENTS[index % ACCENTS.length] as string;
}

/**
 * Where the n-th added department goes: the building grows west along the corridor,
 * alternating north and south of it (like the original wings).
 */
export function annexRoom(
  index: number,
  id: string,
  name: string,
  accent: string,
  plan: Pick<Floorplan, 'size' | 'corridor'>,
): Room {
  const col = Math.floor(index / 2);
  const north = index % 2 === 0;
  const x = -ANNEX_WIDTH * (col + 1);
  const { z0, z1 } = plan.corridor;
  const rect = north ? { x, z: 0, w: ANNEX_WIDTH, d: z0 } : { x, z: z1, w: ANNEX_WIDTH, d: plan.size.d - z1 };
  const rowA = north ? 3.4 : z1 + 5.2;
  const rowB = north ? 7.6 : z1 + 8.8;
  const facing = north ? 180 : 0;
  const slots: Slot[] = [];
  let n = 1;
  for (const z of [rowA, rowB]) {
    for (const dx of [2.5, 5.5, 8.5]) slots.push({ id: `${id}-${n++}`, type: 'desk', x: x + dx, z, facing });
  }
  const cx = x + ANNEX_WIDTH / 2;
  return {
    id,
    name,
    kind: 'team',
    departmentId: id,
    rect,
    accent,
    glass: [north ? 'south' : 'north'],
    doors: [{ side: north ? 'south' : 'north', at: ANNEX_WIDTH / 2, width: 1.6 }],
    slots,
    props: [
      { type: 'whiteboard', x: x + 0.2, z: rect.z + rect.d / 2, w: 0.08, d: 2.6, h: 1.7 },
      { type: 'plant', x: x + ANNEX_WIDTH - 0.6, z: north ? 0.6 : plan.size.d - 0.7, w: 0.6, d: 0.6, h: 1.3 },
    ],
    zones: [],
    models: [],
    decor: [],
    camera: north ? { pos: [cx, 9, 18], target: [cx, 0, 5] } : { pos: [cx, 9, 33], target: [cx, 0, 19] },
  };
}

/** First desk in the room nobody sits at yet. */
export function freeDesk(room: Room, agents: Record<string, AgentState>): Slot | undefined {
  const used = new Set(Object.values(agents).map((a) => a.deskSlotId));
  return room.slots.find((s) => s.type === 'desk' && !used.has(s.id));
}
