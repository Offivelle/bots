import { appearanceItem, roomAppearance, THREAD_ROOM_ITEMS } from '@offivelle/protocol';
import { Group, type Object3D, Vector3 } from 'three';
import { floorplan, roomsById } from '../floorplan.ts';
import { box, line, oval, type Paint, paint, rod, type V3 } from './kit.ts';

/**
 * Common Thread room themes outside the CEO office. Walls-only recolours the room's walls and
 * felt panel; complete also lays a new floor finish, tints the room's seats and adds soft decor
 * placed clear of every desk, seat, door, window and walking route in the floor plan.
 */
export interface Palette {
  walls: string;
  accent: string;
  floor: string;
  /** Chair upholstery in a complete room. */
  seat: string;
  /** Felt walls read woven; plaster walls read as a fine wash. */
  felt?: boolean;
}
export const PALETTES: Record<string, Palette> = {
  studio: { walls: '#9ba78e', accent: '#9ba78e', floor: '#c7ad87', seat: '#ae6046' },
  felt: { walls: '#8794a0', accent: '#5f6f80', floor: '#d6bc94', seat: '#6f8fae', felt: true },
  moss: { walls: '#76835f', accent: '#5d6a4c', floor: '#8a6648', seat: '#7a3a45', felt: true },
  loop: { walls: '#e6dac2', accent: '#c96642', floor: '#e0cfae', seat: '#d6452e' },
  citron: { walls: '#d9d39c', accent: '#b9b46a', floor: '#cdb48e', seat: '#6b6f45' },
  commons: { walls: '#e9dfca', accent: '#91a38a', floor: '#c7ad87', seat: '#91a38a' },
};
export const BASE_ROOMS = floorplan.rooms.map((r) => r.id);
/** Which theme each original room shows (only rooms that aren't realistic). */
export function equippedThemes(state: Parameters<typeof roomAppearance>[0]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of BASE_ROOMS) {
    const theme = roomAppearance(state, id);
    if (theme !== 'realistic') out[id] = theme;
  }
  return out;
}
/** The upholstery colour for a room's seats, when its theme is complete. */
export function seatColor(theme: string | undefined): string | undefined {
  const t = theme ? themeOf(theme) : undefined;
  return t?.complete ? t.palette.seat : undefined;
}
export function themeOf(theme: string) {
  const item = appearanceItem(theme);
  if (!item?.family) return undefined;
  return { item, palette: PALETTES[item.family] as Palette, complete: item.kind === 'environment' };
}
/** Rooms a theme family can dress, for the preview picker. */
export const themedRooms = [...new Set(THREAD_ROOM_ITEMS.flatMap((i) => i.roomIds ?? []))];

const C = {
  oat: paint('#eee2ca'),
  sage: paint('#91a38a'),
  clay: paint('#c96642', 'twill'),
  ink: paint('#303c40', 'twill'),
  brass: paint('#c79b54', 'metal'),
  glow: paint('#fff3dc', 'glow'),
  wood: paint('#b88a5a', 'satin'),
  dark: paint('#2b3236', 'satin'),
};
type Parts = { low: Group; high: Group; ceiling: Group };

// ————— Decor pieces (world coordinates, metres; yaw 0 faces +z) —————

function yawed(parent: Object3D, x: number, z: number, yaw: number) {
  const g = new Group();
  g.position.set(x, 0, z);
  g.rotation.y = (yaw * Math.PI) / 180;
  parent.add(g);
  return g;
}
function rug(p: Parts, x: number, z: number, w: number, d: number, base: Paint, inset?: Paint) {
  box(p.low, base, [x, 0.008, z], [w, 0.014, d]);
  if (inset) box(p.low, inset, [x, 0.012, z], [w - 0.7, 0.012, d - 0.7]);
  // A running stitch around the edge: the collection's construction detail.
  const e = 0.18;
  const pts: V3[] = [
    [x - w / 2 + e, 0.018, z - d / 2 + e],
    [x + w / 2 - e, 0.018, z - d / 2 + e],
    [x + w / 2 - e, 0.018, z + d / 2 - e],
    [x - w / 2 + e, 0.018, z + d / 2 - e],
  ];
  for (let i = 0; i < 4; i++) {
    const a = pts[i] as V3;
    const b = pts[(i + 1) % 4] as V3;
    const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.3));
    for (let k = 0; k < n; k += 2) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      line(
        p.low,
        C.oat,
        [
          [a[0] + (b[0] - a[0]) * t0, 0.02, a[2] + (b[2] - a[2]) * t0],
          [a[0] + (b[0] - a[0]) * t1, 0.02, a[2] + (b[2] - a[2]) * t1],
        ],
        0.008,
      );
    }
  }
}
function roundRug(p: Parts, x: number, z: number, r: number, base: Paint, ring: Paint) {
  rod(p.low, base, [x, 0.008, z], [r, 0.014, r]);
  line(
    p.low,
    ring,
    Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return [x + Math.cos(a) * (r - 0.2), 0.02, z + Math.sin(a) * (r - 0.2)] as V3;
    }),
    0.012,
    true,
  );
}
function pouf(p: Parts, x: number, z: number, r: number, color: Paint) {
  oval(p.low, color, [x, 0.21, z], [r, 0.21, r]);
  rod(p.low, color, [x, 0.12, z], [r * 0.98, 0.22, r * 0.98]);
  oval(p.low, C.oat, [x, 0.42, z], [0.04, 0.015, 0.04]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    line(
      p.low,
      C.oat,
      [
        [x, 0.42, z],
        [x + Math.cos(a) * r * 0.75, 0.38, z + Math.sin(a) * r * 0.75],
        [x + Math.cos(a) * r * 1.0, 0.22, z + Math.sin(a) * r * 1.0],
      ],
      0.005,
    );
  }
}
/** A rounded lounge chair; `round` softens it into a welcome tub chair. */
function chair(p: Parts, x: number, z: number, yaw: number, cover: Paint, legs: Paint, round = false) {
  const g = yawed(p.low, x, z, yaw);
  if (round) {
    oval(g, cover, [0, 0.36, 0], [0.42, 0.22, 0.4]);
    rod(g, cover, [0, 0.28, -0.05], [0.4, 0.3, 0.36]);
    oval(g, cover, [0, 0.62, -0.18], [0.42, 0.24, 0.2]);
    oval(g, paint('#eee2ca', 'knit'), [0, 0.5, 0.02], [0.32, 0.07, 0.3]);
    rod(g, legs, [0, 0.06, 0], [0.32, 0.06, 0.3]);
    return;
  }
  box(g, cover, [0, 0.38, 0.02], [0.72, 0.2, 0.66]);
  box(g, cover, [0, 0.66, -0.26], [0.72, 0.5, 0.18], [-0.12, 0, 0]);
  for (const side of [-1, 1]) {
    box(g, cover, [side * 0.33, 0.5, 0.02], [0.14, 0.32, 0.66]);
    for (const dz of [-0.24, 0.26]) rod(g, legs, [side * 0.28, 0.13, dz], [0.022, 0.26, 0.022]);
  }
  box(g, paint('#eee2ca', 'knit'), [0, 0.5, 0.05], [0.5, 0.06, 0.48]);
}
function floorLamp(p: Parts, x: number, z: number, shade: Paint) {
  rod(p.low, C.brass, [x, 0.015, z], [0.16, 0.03, 0.16]);
  rod(p.low, C.brass, [x, 0.6, z], [0.014, 1.2, 0.014]);
  rod(p.high, C.brass, [x, 1.35, z], [0.014, 0.3, 0.014]);
  oval(p.high, C.glow, [x, 1.5, z], [0.08, 0.06, 0.08]);
  rod(p.high, shade, [x, 1.56, z], [0.2, 0.26, 0.2]);
}
function sideTable(p: Parts, x: number, z: number, top: Paint) {
  rod(p.low, top, [x, 0.5, z], [0.24, 0.035, 0.24]);
  rod(p.low, C.brass, [x, 0.25, z], [0.02, 0.5, 0.02]);
  rod(p.low, C.brass, [x, 0.01, z], [0.14, 0.02, 0.14]);
}
/** A task lamp on the desk of a floor-plan seat (desks stand 0.62 m in front of the seat). */
function deskLamp(p: Parts, slotId: string, shade: Paint, base: Paint) {
  for (const room of floorplan.rooms) {
    const s = room.slots.find((slot) => slot.id === slotId);
    if (!s) continue;
    const yaw = (s.facing * Math.PI) / 180;
    const at = new Vector3(0.5, 0, 0.15).applyAxisAngle(new Vector3(0, 1, 0), yaw);
    const x = s.x + Math.sin(yaw) * 0.62 + at.x;
    const z = s.z + Math.cos(yaw) * 0.62 + at.z;
    rod(p.low, base, [x, 0.77, z], [0.075, 0.02, 0.075]);
    line(
      p.low,
      base,
      [
        [x, 0.78, z],
        [x, 0.98, z - Math.cos(yaw) * 0.04],
        [x - Math.sin(yaw) * 0.08, 1.08, z - Math.cos(yaw) * 0.1],
      ],
      0.009,
    );
    oval(p.low, shade, [x - Math.sin(yaw) * 0.1, 1.08, z - Math.cos(yaw) * 0.12], [0.08, 0.06, 0.08]);
    oval(p.low, C.glow, [x - Math.sin(yaw) * 0.1, 1.04, z - Math.cos(yaw) * 0.12], [0.045, 0.03, 0.045]);
  }
}
/** A flat wall piece; `facing` is the direction the piece faces into the room. */
function onWall(
  parent: Object3D,
  x: number,
  y: number,
  z: number,
  facing: 'east' | 'west' | 'north' | 'south',
) {
  const g = yawed(parent, x, z, { east: 90, west: 270, south: 0, north: 180 }[facing]);
  g.position.y = y;
  return g;
}
function pinboard(
  p: Parts,
  x: number,
  y: number,
  z: number,
  facing: 'east' | 'west' | 'north' | 'south',
  frame: Paint,
) {
  const g = onWall(p.high, x, y, z, facing);
  box(g, frame, [0, 0, 0.0], [1.6, 1.0, 0.05]);
  box(g, paint('#b8875a', 'stone'), [0, 0, 0.022], [1.46, 0.86, 0.02]);
  const cards: Array<[number, number, Paint]> = [
    [-0.5, 0.18, C.oat],
    [-0.15, 0.22, paint('#eee2ca', 'satin')],
    [0.25, 0.15, C.sage],
    [0.52, -0.12, C.oat],
    [-0.38, -0.2, C.clay],
    [0.05, -0.18, C.oat],
  ];
  for (const [cx, cy, card] of cards) {
    box(g, card, [cx, cy, 0.036], [0.26, 0.2, 0.006], [0, 0, cx * 0.08]);
    oval(g, C.brass, [cx, cy + 0.08, 0.042], [0.012, 0.012, 0.01]);
  }
  line(
    g,
    C.clay,
    [
      [-0.5, 0.18, 0.045],
      [-0.15, 0.22, 0.045],
      [0.25, 0.15, 0.045],
      [0.52, -0.12, 0.045],
    ],
    0.004,
  );
}
/** Original loop mural: a broken loop, three offset stitches and free brush loops. */
function loopMural(
  p: Parts,
  x: number,
  y: number,
  z: number,
  facing: 'east' | 'west' | 'north' | 'south',
  size = 1,
) {
  const g = onWall(p.high, x, y, z, facing);
  g.scale.setScalar(size);
  box(g, paint('#f3ead6', 'knit'), [0, 0, 0], [1.1, 1.3, 0.04]);
  const arc = (r: number, a0: number, a1: number, cx: number, cy: number, color: Paint, w: number) =>
    line(
      g,
      color,
      Array.from({ length: 16 }, (_, i) => {
        const a = a0 + ((a1 - a0) * i) / 15;
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0.03] as V3;
      }),
      w,
    );
  arc(0.36, 0.5, 0.5 + Math.PI * 1.65, 0, 0.08, paint('#d6452e', 'twill'), 0.045);
  arc(0.2, 2.2, 2.2 + Math.PI * 1.4, 0.12, -0.25, C.clay, 0.022);
  arc(0.14, -0.6, -0.6 + Math.PI * 1.5, -0.25, 0.38, C.sage, 0.018);
  for (let i = -1; i <= 1; i++) box(g, C.ink, [i * 0.15, 0.07, 0.05], [0.05, 0.38, 0.012], [0, 0, -0.16]);
}
/** A thin wayfinding stripe along a wall, broken at doorways. */
function stripe(p: Parts, from: [number, number], to: [number, number], y: number, color: Paint) {
  const [x0, z0] = from;
  const [x1, z1] = to;
  box(
    p.low,
    color,
    [(x0 + x1) / 2, y, (z0 + z1) / 2],
    [Math.abs(x1 - x0) || 0.014, 0.05, Math.abs(z1 - z0) || 0.014],
  );
}
function baffle(p: Parts, x: number, z: number, along: 'x' | 'z', length: number, color: Paint) {
  box(p.ceiling, color, [x, 2.75, z], along === 'x' ? [length, 0.42, 0.05] : [0.05, 0.42, length]);
  for (const k of [-0.4, 0.4]) {
    const dx = along === 'x' ? k * length : 0;
    const dz = along === 'z' ? k * length : 0;
    line(
      p.ceiling,
      C.dark,
      [
        [x + dx, 2.96, z + dz],
        [x + dx, 3.18, z + dz],
      ],
      0.004,
    );
  }
}
function pendant(p: Parts, x: number, z: number, shade: Paint) {
  line(
    p.ceiling,
    C.dark,
    [
      [x, 3.18, z],
      [x, 2.32, z],
    ],
    0.006,
  );
  oval(p.ceiling, shade, [x, 2.24, z], [0.2, 0.12, 0.2]);
  oval(p.ceiling, C.glow, [x, 2.15, z], [0.12, 0.05, 0.12]);
}
function cushion(p: Parts, x: number, y: number, z: number, yaw: number, color: Paint) {
  const g = yawed(p.low, x, z, yaw);
  box(g, color, [0, y, 0], [0.44, 0.4, 0.14], [-0.2, 0, 0]);
  line(
    g,
    C.oat,
    [
      [-0.14, y + 0.1, 0.07],
      [0, y + 0.13, 0.08],
      [0.14, y + 0.1, 0.07],
    ],
    0.005,
  );
}

// ————— Rooms —————

type Build = (p: Parts) => void;
const W = 0.075; // inner wall face offset (wall half-thickness + clearance)

/** Shown with walls-only and complete (wayfinding is part of the wall treatment). */
const WALLS: Record<string, Build> = {
  meeting: (p) => stripe(p, [36 + W, 0.4], [36 + W, 10.6], 0.95, C.sage),
  break: (p) => stripe(p, [12 + W, 14.4], [12 + W, 25.6], 0.95, C.sage),
  lobby: (p) => {
    stripe(p, [20 + W, 14.4], [20 + W, 25.6], 0.95, C.sage);
    stripe(p, [20.3, 14 + W], [24.4, 14 + W], 0.95, C.sage);
    stripe(p, [27.6, 14 + W], [31.7, 14 + W], 0.95, C.clay);
  },
};
const COMPLETE: Record<string, Build> = {
  engineering: (p) => {
    rug(p, 7, 5.5, 12, 7.4, paint('#5f6f80', 'twill'), paint('#7f8c99', 'knit'));
    for (const id of ['eng-1', 'eng-2', 'eng-3', 'eng-4', 'eng-5', 'eng-6', 'eng-7', 'eng-8'])
      deskLamp(p, id, C.clay, C.ink);
    const felts = [paint('#5f6f80'), C.clay, paint('#8794a0'), C.sage];
    for (const [i, x] of [2.5, 5.5, 8.5, 11.5].entries()) baffle(p, x, 5.5, 'z', 2.2, felts[i] as Paint);
    pouf(p, 14.4, 2.5, 0.3, paint('#6f8fae'));
    pouf(p, 13.75, 1.65, 0.26, C.clay);
  },
  lab: (p) => {
    rug(p, 19, 7.6, 4.2, 4.2, paint('#5f6f80', 'twill'), paint('#7f8c99', 'knit'));
    pinboard(p, 16 + W, 1.55, 5.2, 'east', paint('#5f6f80', 'knit'));
    pouf(p, 17.0, 9.6, 0.28, paint('#6f8fae'));
    baffle(p, 19, 4.4, 'x', 3.6, paint('#5f6f80'));
  },
  research: (p) => {
    rug(p, 29, 5.5, 9.6, 6.8, paint('#8a7a5a', 'twill'), paint('#a08e68', 'knit'));
    for (const id of ['res-1', 'res-2', 'res-3', 'res-4', 'lib-1', 'lib-2'])
      deskLamp(p, id, paint('#3f6b4a', 'gloss'), C.brass);
    chair(p, 33.2, 1.3, 0, paint('#7a3a45', 'fleece'), C.wood);
    chair(p, 34.65, 1.3, 0, paint('#7a3a45', 'fleece'), C.wood);
    sideTable(p, 33.93, 1.0, paint('#5d6a4c', 'satin'));
    floorLamp(p, 35.25, 0.55, paint('#5d6a4c', 'knit'));
  },
  marketing: (p) => {
    rug(p, 6, 21.3, 10.4, 6.6, paint('#c9b48d', 'twill'), paint('#ddcdaa', 'knit'));
    // Bold loops laid into the rug in the aisle between the desk rows.
    for (const [x, color] of [
      [3, paint('#d6452e', 'twill')],
      [6, C.clay],
      [9, C.sage],
    ] as const)
      line(
        p.low,
        color,
        Array.from({ length: 18 }, (_, i) => {
          const a = 0.6 + (i / 17) * Math.PI * 1.65;
          return [x + Math.cos(a) * 0.55, 0.026, 21.35 + Math.sin(a) * 0.55] as V3;
        }),
        0.014,
      );
    loopMural(p, 12 - W, 1.65, 22.85, 'west', 0.95);
    pouf(p, 10.0, 25.0, 0.3, paint('#d6452e'));
    pouf(p, 10.8, 24.35, 0.26, C.clay);
    pouf(p, 0.85, 24.8, 0.28, paint('#d6452e'));
    pouf(p, 1.6, 25.4, 0.24, C.sage);
  },
  sales: (p) => {
    rug(p, 42.4, 21.9, 8.4, 4.4, paint('#7d8150', 'twill'), paint('#b9b46a', 'knit'));
    roundRug(p, 43.5, 15.3, 1.05, paint('#c9c66a', 'knit'), C.oat);
    chair(p, 42.9, 15.05, 0, paint('#c9c66a', 'fleece'), C.wood, true);
    chair(p, 44.1, 15.05, 0, paint('#b9b46a', 'fleece'), C.wood, true);
    floorLamp(p, 43.5, 14.45, paint('#eee2ca', 'knit'));
  },
  meeting: (p) => {
    rug(p, 42, 5, 6.6, 3.8, paint('#b8bb9b', 'twill'), paint('#cfcfb2', 'knit'));
    for (const x of [40.5, 42, 43.5]) pendant(p, x, 5, C.sage);
  },
  break: (p) => {
    rug(p, 16, 22.3, 3.6, 2.6, paint('#b8bb9b', 'twill'), paint('#cfcfb2', 'knit'));
    cushion(p, 14.55, 0.62, 24.62, 180, C.clay);
    cushion(p, 16.0, 0.62, 24.62, 180, C.sage);
    cushion(p, 17.45, 0.62, 24.62, 180, C.clay);
    pouf(p, 13.3, 16.6, 0.28, C.clay);
    pouf(p, 13.95, 15.9, 0.24, C.sage);
  },
  lobby: (p) => {
    rug(p, 26, 24.4, 3.2, 2.0, paint('#91a38a', 'twill'), paint('#a8b8a0', 'knit'));
    roundRug(p, 23.3, 21, 1.5, paint('#b8bb9b', 'knit'), C.clay);
    cushion(p, 22.05, 0.62, 19.75, 90, C.clay);
    cushion(p, 22.05, 0.62, 22.25, 90, C.sage);
  },
};
/** Decor for one room: `low` stays in the cutaway overview, `high` shows inside rooms, `ceiling` only under a ceiling. */
export function buildDecor(roomId: string, theme: string, parts: Parts) {
  const t = themeOf(theme);
  if (!t || !roomsById.has(roomId)) return;
  WALLS[roomId]?.(parts);
  if (t.complete) COMPLETE[roomId]?.(parts);
}
