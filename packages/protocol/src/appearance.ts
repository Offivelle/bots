import { z } from 'zod';

export const PURL = 'CommonThread_Purl';
export const THREAD_WALLS = 'thread-walls';
export const THREAD_STUDIO = 'thread-studio';
export const THREAD_COLLECTION = 'common-thread';
export const AppearanceState = z.object({
  owned: z.array(z.string()),
  rooms: z.record(z.string(), z.string()),
  /** `character`/`office` may also be a collection id: each agent or room then gets that collection's own pick. */
  defaults: z.object({ character: z.string(), office: z.string() }),
  /** The realistic person an agent wore before a collection skin, so switching back restores them. */
  previous: z.record(z.string(), z.string()).default({}),
});
export type AppearanceState = z.infer<typeof AppearanceState>;
export const initialAppearance = (): AppearanceState => ({
  owned: [],
  rooms: {},
  defaults: { character: 'realistic', office: 'realistic' },
  previous: {},
});
export interface AppearanceItem {
  id: string;
  name: string;
  kind: 'skin' | 'walls' | 'environment' | 'collection';
  description: string;
  priceCents: number;
  includes?: string[];
  roomIds?: string[];
  /** Skins: the department this character was designed for. */
  departmentId?: string;
  /** Room items: the theme family (one walls + one complete item per family). */
  family?: string;
}

/** One original character per department. Purl leads the executive office. */
const ROSTER: Array<[name: string, departmentId: string, description: string]> = [
  ['Purl', 'executive', 'Sage knit, ink cargos, clay sneakers. A curious studio creature.'],
  ['Iona', 'hr', 'Saffron cardigan, oat wide trousers, a curled bun and a woven notebook satchel.'],
  ['Ledger', 'finance', 'An otter in an ink quilted vest over moss rib knit, with brass rims.'],
  ['Sable', 'legal', 'Aubergine wrap coat, oat fleece collar, silver side-part and a document case.'],
  ['Rivet', 'engineering', 'A rock creature in a washed blue hoodie, tool cargos and safety glasses.'],
  ['Pivot', 'product', 'Sage technical vest, wide ink denim, an angular bob and a tablet folio.'],
  ['Vellum', 'design', 'A ceramic-masked figure in an oat puffer and brush-loop painted trousers.'],
  ['Mica', 'marketing', 'Vermilion knit, cream fleece culottes, cropped curls and an embroidered scarf.'],
  ['Fenn', 'sales', 'A hound in a citron hoodie and olive utility trousers, with a messenger bag.'],
  ['Tack', 'operations', 'A russet bird in a rust corded puffer, cargo shorts and a phone lanyard.'],
  ['Orin', 'research', 'Wine and ink layered coat, shearling trim, knit cap and a white beard.'],
  ['Lilt', 'data', 'A long-tailed civet in an oat rib turtleneck, with narrow glasses and a pendant.'],
  ['Patch', 'it', 'A folded-ear creature in a charcoal sweatshirt, sage cargos and a utility pack.'],
];
export const THREAD_ROSTER: readonly AppearanceItem[] = ROSTER.map(([name, departmentId, description]) => ({
  id: `CommonThread_${name}`,
  name,
  kind: 'skin',
  priceCents: 0,
  departmentId,
  description,
}));

/** Each family: one walls-only item and one complete item, for the rooms it was measured for. */
const FAMILIES: Array<{
  family: string;
  roomIds: string[];
  walls: [id: string, name: string, description: string];
  complete: [id: string, name: string, description: string];
}> = [
  {
    family: 'studio',
    roomIds: ['ceo'],
    walls: [
      THREAD_WALLS,
      'Sage Wash',
      'CEO office walls and original thread artwork. Keeps the existing floor, furniture and lighting.',
    ],
    complete: [
      THREAD_STUDIO,
      'Thread Studio',
      'CEO office walls, cork floor, rounded furniture, woven cushions and warm lighting.',
    ],
  },
  {
    family: 'felt',
    roomIds: ['engineering', 'lab'],
    walls: [
      'thread-felt-walls',
      'Felt Wash',
      'Blue-gray felt walls and panels. Floor, desks and lights stay.',
    ],
    complete: [
      'thread-felt-workshop',
      'Felt Workshop',
      'Blue-gray felt, warm birch floor, clay task lamps, felt seat covers and a stitched pinboard.',
    ],
  },
  {
    family: 'moss',
    roomIds: ['research'],
    walls: ['thread-moss-walls', 'Moss Wash', 'Moss wool walls. Floor, shelves, desks and lights stay.'],
    complete: [
      'thread-moss-library',
      'Moss Library',
      'Moss wool walls, walnut floor, wine reading chairs, brass library lamps and a woven rug.',
    ],
  },
  {
    family: 'loop',
    roomIds: ['marketing'],
    walls: [
      'thread-loop-walls',
      'Oat Loop',
      'Oat walls with clay accent panels. Floor, desks and lights stay.',
    ],
    complete: [
      'thread-loop-studio',
      'Loop Studio',
      'Oat walls, bold loop murals, vermilion cushions and seats, poufs and a pale ash floor.',
    ],
  },
  {
    family: 'citron',
    roomIds: ['sales'],
    walls: ['thread-citron-walls', 'Citron Wash', 'Soft citron walls. Floor, desks and lights stay.'],
    complete: [
      'thread-citron-lounge',
      'Citron Lounge',
      'Citron walls, rounded welcome chairs, olive seats, a round rug and warm brass lamps.',
    ],
  },
  {
    family: 'commons',
    roomIds: ['meeting', 'break', 'lobby'],
    walls: [
      'thread-commons-walls',
      'Oat Wayfinding',
      'Oat walls with sage wayfinding stripes. All else stays.',
    ],
    complete: [
      'thread-commons',
      'Thread Commons',
      'Oat walls, wayfinding stitches, cork floor, sage and clay seats, cushions and woven rugs.',
    ],
  },
];
export const THREAD_ROOM_ITEMS: readonly AppearanceItem[] = FAMILIES.flatMap((f) => [
  {
    id: f.walls[0],
    name: f.walls[1],
    kind: 'walls' as const,
    priceCents: 0,
    roomIds: f.roomIds,
    family: f.family,
    description: f.walls[2],
  },
  {
    id: f.complete[0],
    name: f.complete[1],
    kind: 'environment' as const,
    priceCents: 0,
    roomIds: f.roomIds,
    family: f.family,
    description: f.complete[2],
  },
]);

/** Everything that can be owned. Prices are server-side only; nothing here is paid yet. */
export const APPEARANCE_CATALOG: readonly AppearanceItem[] = [
  ...THREAD_ROSTER,
  ...THREAD_ROOM_ITEMS,
  {
    id: THREAD_COLLECTION,
    name: 'Common Thread · 01',
    kind: 'collection',
    priceCents: 0,
    includes: [...THREAD_ROSTER, ...THREAD_ROOM_ITEMS].map((i) => i.id),
    description: 'Thirteen characters, one per department, and themes for every original room.',
  },
];
export const appearanceItem = (id: string) => APPEARANCE_CATALOG.find((i) => i.id === id);

/** Owned directly, or through a collection that includes it (a collection also grants later additions). */
export function ownsItem(state: AppearanceState, id: string): boolean {
  if (id === 'realistic' || state.owned.includes(id)) return true;
  return APPEARANCE_CATALOG.some((c) => c.includes?.includes(id) && state.owned.includes(c.id));
}
export const isThreadSkin = (id: string | undefined): id is `CommonThread_${string}` =>
  !!id && THREAD_ROSTER.some((s) => s.id === id);

/** The collection character made for a department (Purl for the executive team and unknown ones). */
export function rosterSkin(departmentId: string | undefined): string {
  return THREAD_ROSTER.find((s) => s.departmentId === departmentId)?.id ?? PURL;
}

/** The complete theme a collection has for a room, if any. */
export function roomTheme(roomId: string, kind: 'walls' | 'environment' = 'environment') {
  return THREAD_ROOM_ITEMS.find((i) => i.kind === kind && i.roomIds?.includes(roomId))?.id;
}

export const AppearanceCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('acquire'), itemId: z.string() }).strict(),
  z.object({ action: z.literal('skin'), itemId: z.string(), agentId: z.string() }).strict(),
  z.object({ action: z.literal('room'), itemId: z.string(), roomId: z.string() }).strict(),
  z.object({ action: z.literal('collection'), agentId: z.string(), roomId: z.string() }).strict(),
  /** Everyone at once: each agent gets their department's character, each room its complete theme. */
  z.object({ action: z.literal('company'), look: z.enum(['collection', 'realistic']) }).strict(),
  z.object({ action: z.literal('defaults'), character: z.string(), office: z.string() }).strict(),
]);
export type AppearanceCommand = z.infer<typeof AppearanceCommand>;

/** What a room shows: its own choice, else the company default where it fits; owned items only. */
export function roomAppearance(state: AppearanceState, roomId: string): string {
  const chosen = state.rooms[roomId];
  let id = chosen ?? state.defaults.office;
  if (!chosen && id === THREAD_COLLECTION) id = roomTheme(roomId) ?? 'realistic';
  const item = appearanceItem(id);
  return item?.roomIds?.includes(roomId) && ownsItem(state, id) ? id : 'realistic';
}

/**
 * What an agent wears: a collection skin id, or their realistic person (an avatar id, or
 * undefined for the stable automatic pick). Unowned skins fall back to realistic.
 */
export function characterAppearance(
  state: AppearanceState,
  agent: { id?: string; appearance?: string; departmentId?: string } | undefined,
): string | undefined {
  let choice = agent?.appearance ?? state.defaults.character;
  if (choice === THREAD_COLLECTION) choice = rosterSkin(agent?.departmentId);
  if (isThreadSkin(choice)) return ownsItem(state, choice) ? choice : undefined;
  return choice === 'realistic' ? undefined : choice;
}
