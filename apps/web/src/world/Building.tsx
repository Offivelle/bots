import type { Room, Side, Slot } from '@offivelle/protocol';
import type { ThreeEvent } from '@react-three/fiber';
import { Suspense, useMemo } from 'react';
import { Color } from 'three';
import { api } from '../net/api.ts';
import { SITE } from '../site/mode.ts';
import { focusRoom, selectAgent, worldStore } from '../state/worldStore.ts';
import { ThemeAccents } from './common-thread/Accents.tsx';
import { useRoomThemes } from './common-thread/useRoomTheme.ts';
import { DeskScreens } from './DeskScreens.tsx';
import { FurnitureInstances } from './FurnitureInstances.tsx';
import { floorplan, roomCenter } from './floorplan.ts';
import { useRooms } from './layout.ts';
import { Furniture, LaterDecor, Shell } from './Shell.tsx';

/** Greybox pass: walls are cut at 1.15 m so the whole floor reads from above, like an architect's model. */
const WALL_H = 1.15;
const WALL_T = 0.12;

const WALL_COLOR = '#f1eee7';
const GLASS_COLOR = '#a9cfe0';
const FRAME_COLOR = '#24272b';

function tint(hex: string, amount: number): string {
  return new Color('#ece8df').lerp(new Color(hex), amount).getStyle();
}

interface Segment {
  x: number;
  z: number;
  len: number;
  horizontal: boolean;
  glass: boolean;
}

/** Splits each side of a room into wall segments around its doors. Walls sit just inside the room rect. */
function roomWalls(room: Room): Segment[] {
  const { x, z, w, d } = room.rect;
  const out: Segment[] = [];
  const sides: Array<{ side: Side; start: number; len: number; fixed: number; horizontal: boolean }> = [
    { side: 'north', start: x, len: w, fixed: z + WALL_T / 2, horizontal: true },
    { side: 'south', start: x, len: w, fixed: z + d - WALL_T / 2, horizontal: true },
    { side: 'west', start: z, len: d, fixed: x + WALL_T / 2, horizontal: false },
    { side: 'east', start: z, len: d, fixed: x + w - WALL_T / 2, horizontal: false },
  ];
  for (const s of sides) {
    const gaps = room.doors
      .filter((door) => door.side === s.side)
      .map((door) => [door.at - door.width / 2, door.at + door.width / 2] as const)
      .sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    const pieces: Array<[number, number]> = [];
    for (const [g0, g1] of gaps) {
      if (g0 > cursor) pieces.push([cursor, g0]);
      cursor = Math.max(cursor, g1);
    }
    if (cursor < s.len) pieces.push([cursor, s.len]);
    for (const [a, b] of pieces) {
      const mid = s.start + (a + b) / 2;
      out.push({
        x: s.horizontal ? mid : s.fixed,
        z: s.horizontal ? s.fixed : mid,
        len: b - a,
        horizontal: s.horizontal,
        glass: room.glass.includes(s.side),
      });
    }
  }
  return out;
}

function Wall({ seg }: { seg: Segment }) {
  const size: [number, number, number] = seg.horizontal
    ? [seg.len, WALL_H, WALL_T]
    : [WALL_T, WALL_H, seg.len];
  if (seg.glass) {
    const frame: [number, number, number] = seg.horizontal
      ? [seg.len, 0.05, WALL_T + 0.02]
      : [WALL_T + 0.02, 0.05, seg.len];
    return (
      <group position={[seg.x, 0, seg.z]}>
        <mesh position={[0, WALL_H / 2, 0]}>
          <boxGeometry args={size} />
          <meshPhysicalMaterial
            color={GLASS_COLOR}
            transparent
            opacity={0.22}
            roughness={0.05}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, WALL_H, 0]} castShadow>
          <boxGeometry args={frame} />
          <meshStandardMaterial color={FRAME_COLOR} roughness={0.5} metalness={0.6} />
        </mesh>
      </group>
    );
  }
  return (
    <mesh position={[seg.x, WALL_H / 2, seg.z]} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={WALL_COLOR} roughness={0.92} />
    </mesh>
  );
}

function SlotMarker({ slot }: { slot: Slot }) {
  // Desks and chairs are drawn together by FurnitureInstances.
  switch (slot.type) {
    case 'queue':
      // The front desk's waiting spots: the website shows the office without them (they'd only
      // look like red circles on the floor to a visitor).
      if (SITE) return null;
      return (
        <mesh position={[slot.x, 0.012, slot.z]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.28, 0.36, 32]} />
          <meshBasicMaterial color="#e25555" transparent opacity={0.55} />
        </mesh>
      );
    case 'entry':
      return (
        <mesh position={[slot.x, 0.01, slot.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[2.2, 1.2]} />
          <meshStandardMaterial color="#3b3530" roughness={1} />
        </mesh>
      );
    default:
      return null;
  }
}

/** Invisible, clickable floor: select nothing on click, fly into the room on double-click. */
function RoomHitArea({ room }: { room: Room }) {
  const c = roomCenter(room);
  const onDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    focusRoom(room.id);
  };
  return (
    <mesh
      position={[c.x, 0.01, c.z]}
      rotation={[-Math.PI / 2, 0, 0]}
      onDoubleClick={onDoubleClick}
      onClick={(e) => {
        // A drag that ends on the floor turned the camera; it wasn't a click.
        if (e.delta > 4) return;
        // Placing a made object: the click puts it here.
        const placing = worldStore.getState().placingPropId;
        if (placing) {
          e.stopPropagation();
          worldStore.setState({ placingPropId: null });
          void api.updateProp(placing, { roomId: room.id, x: e.point.x, z: e.point.z });
          return;
        }
        selectAgent(null);
      }}
    >
      <planeGeometry args={[room.rect.w, room.rect.d]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

/** Greybox floor and cut walls — for rooms the Blender shell does not cover (yet). */
function RoomStructure({ room }: { room: Room }) {
  const walls = useMemo(() => roomWalls(room), [room]);
  const c = roomCenter(room);
  return (
    <group>
      <mesh position={[c.x, 0.002, c.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[room.rect.w, room.rect.d]} />
        <meshStandardMaterial color={tint(room.accent, 0.16)} roughness={0.85} />
      </mesh>
      {walls.map((seg, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: wall segments are static geometry derived from the plan
        <Wall key={i} seg={seg} />
      ))}
    </group>
  );
}

/** Greybox desks, chairs and props — until a room is furnished with real models. */
function RoomFurniture({ room }: { room: Room }) {
  return (
    <group>
      {room.zones.map((zone) => (
        <mesh
          key={zone.id}
          position={[zone.rect.x + zone.rect.w / 2, 0.006, zone.rect.z + zone.rect.d / 2]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry args={[zone.rect.w - 0.2, zone.rect.d - 0.2]} />
          <meshStandardMaterial color={tint(room.accent, 0.5)} roughness={0.95} transparent opacity={0.45} />
        </mesh>
      ))}
      {room.slots.map((slot) => (
        <SlotMarker key={slot.id} slot={slot} />
      ))}
    </group>
  );
}

function CorridorGreybox({ x0, x1, endWalls }: { x0: number; x1: number; endWalls: number[] }) {
  const { z0, z1 } = floorplan.corridor;
  if (x1 - x0 <= 0) return null;
  return (
    <group>
      <mesh position={[(x0 + x1) / 2, 0.001, (z0 + z1) / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[x1 - x0, z1 - z0]} />
        <meshStandardMaterial color="#d6d2c8" roughness={0.75} />
      </mesh>
      {endWalls.map((x) => (
        <mesh key={x} position={[x, WALL_H / 2, (z0 + z1) / 2]} castShadow receiveShadow>
          <boxGeometry args={[WALL_T, WALL_H, z1 - z0]} />
          <meshStandardMaterial color={WALL_COLOR} roughness={0.92} />
        </mesh>
      ))}
    </group>
  );
}

/** Shown while the Blender shell streams in (and if it is missing): the original greybox. */
function BaseGreybox() {
  return (
    <group>
      <CorridorGreybox x0={0} x1={floorplan.size.w} endWalls={[WALL_T / 2, floorplan.size.w - WALL_T / 2]} />
      {floorplan.rooms.map((room) => (
        <RoomStructure key={room.id} room={room} />
      ))}
    </group>
  );
}

export function Building() {
  const themes = useRoomThemes();
  const rooms = useRooms();
  const { w: maxX, d } = floorplan.size;
  const baseIds = useMemo(() => new Set(floorplan.rooms.map((r) => r.id)), []);
  // New departments extend the building (and its corridor) west of x = 0.
  const minX = Math.min(0, ...rooms.map((r) => r.rect.x));
  const width = maxX - minX;
  const midX = (minX + maxX) / 2;
  return (
    <group>
      {/* Slab top sits 2 cm below the floors so they never z-fight. */}
      <mesh position={[midX, -0.08, d / 2]} receiveShadow>
        <boxGeometry args={[width + 0.6, 0.12, d + 0.6]} />
        <meshStandardMaterial color="#3a3f45" roughness={0.9} />
      </mesh>
      <Suspense fallback={<BaseGreybox />}>
        <Shell />
        <Furniture />
      </Suspense>
      <LaterDecor />
      <CorridorGreybox x0={minX} x1={0} endWalls={minX < 0 ? [minX + WALL_T / 2] : []} />
      <ThemeAccents themes={themes} />
      <FurnitureInstances rooms={rooms} themes={themes} />
      {/* What each agent is really making, on its desk's monitor (not on the website's show office). */}
      {!SITE && <DeskScreens rooms={rooms} />}
      {rooms.map((room) => (
        <group key={room.id}>
          <RoomHitArea room={room} />
          {!baseIds.has(room.id) && <RoomStructure room={room} />}
          {room.models.length === 0 && <RoomFurniture room={room} />}
        </group>
      ))}
    </group>
  );
}
