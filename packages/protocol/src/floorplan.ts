import { z } from 'zod';

/**
 * The floor plan is the single source of truth for the building: the browser greybox,
 * the Blender build scripts, the navmesh, the minimap and the camera anchors all read it.
 *
 * Coordinates are meters. x grows east, z grows south, y is up. A slot's `facing` is a yaw
 * in degrees: 0 faces +z (south), 90 faces +x (east), 180 faces -z (north), 270 faces -x (west).
 */

const Rect = z.object({ x: z.number(), z: z.number(), w: z.number(), d: z.number() });
export type Rect = z.infer<typeof Rect>;

export const Side = z.enum(['north', 'south', 'east', 'west']);
export type Side = z.infer<typeof Side>;

const Door = z.object({
  side: Side,
  /** Offset of the door center along the wall, measured from the rect's min x (north/south) or min z (east/west). */
  at: z.number(),
  width: z.number(),
  /** Leads outside the building instead of to the corridor. */
  exterior: z.boolean().optional(),
});
export type Door = z.infer<typeof Door>;

export const SlotType = z.enum([
  'desk',
  'seat',
  'queue',
  'bench',
  'counter',
  'kiosk',
  'sofa',
  'stool',
  'entry',
]);
export type SlotType = z.infer<typeof SlotType>;

const Slot = z.object({
  id: z.string(),
  type: SlotType,
  x: z.number(),
  z: z.number(),
  facing: z.number(),
});
export type Slot = z.infer<typeof Slot>;

export const PropType = z.enum([
  'counter',
  'table',
  'sofa',
  'rack',
  'cabinet',
  'kiosk',
  'coffee',
  'whiteboard',
  'cubbies',
  'shelf',
  'plant',
  'bench',
]);
export type PropType = z.infer<typeof PropType>;

const Prop = z.object({
  type: PropType,
  x: z.number(),
  z: z.number(),
  w: z.number(),
  d: z.number(),
  h: z.number(),
  rot: z.number().optional(),
});
export type Prop = z.infer<typeof Prop>;

const Zone = z.object({ id: z.string(), name: z.string(), rect: Rect });

/**
 * A real 3D model (from assets.manifest.json) placed in a room. Rooms that list models are
 * "furnished": the greybox desks and props are not drawn for them.
 */
const Model = z.object({
  asset: z.string(),
  x: z.number(),
  z: z.number(),
  /** Height of the model's base above the floor (e.g. on a desk, or hung from the ceiling). */
  y: z.number().default(0),
  facing: z.number().default(0),
  scale: z.number().default(1),
});
export type Model = z.infer<typeof Model>;

export const RoomKind = z.enum(['team', 'lab', 'library', 'meeting', 'break', 'lobby', 'ceo', 'custom']);
export type RoomKind = z.infer<typeof RoomKind>;

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

export const Room = z.object({
  id: z.string(),
  name: z.string(),
  kind: RoomKind,
  departmentId: z.string().optional(),
  rect: Rect,
  accent: z.string(),
  /** Sides built as glass partitions instead of solid walls. */
  glass: z.array(Side).default([]),
  doors: z.array(Door),
  slots: z.array(Slot).default([]),
  props: z.array(Prop).default([]),
  zones: z.array(Zone).default([]),
  models: z.array(Model).default([]),
  /** Real models that only decorate (books, plants, pictures): the room keeps its greybox furniture. */
  decor: z.array(Model).default([]),
  camera: z.object({ pos: Vec3, target: Vec3 }),
});
export type Room = z.infer<typeof Room>;

export const Floorplan = z.object({
  version: z.literal(1),
  name: z.string(),
  size: z.object({ w: z.number(), d: z.number() }),
  wallHeight: z.number(),
  corridor: z.object({ z0: z.number(), z1: z.number() }),
  overview: z.object({ pos: Vec3, target: Vec3 }),
  rooms: z.array(Room),
});
export type Floorplan = z.infer<typeof Floorplan>;
