import { type Door, Floorplan, type Room, type Slot } from '@offivelle/protocol';
import raw from '../../../../assets-src/floorplan/office.floorplan.json';

export const floorplan: Floorplan = Floorplan.parse(raw);

export interface SlotRef {
  slot: Slot;
  room: Room;
}

/**
 * Live lookups over the whole building: the floor plan's rooms plus rooms added at runtime
 * (new departments). Mutated in place by `setCustomRooms`, so readers always see the latest.
 */
export const roomsById = new Map<string, Room>();
export const slotsById = new Map<string, SlotRef>();
let rooms: Room[] = [];
/** West edge of the building; the corridor grows past 0 when departments are added. */
export let buildingMinX = 0;

export function allRooms(): readonly Room[] {
  return rooms;
}

export function setCustomRooms(custom: readonly Room[]): void {
  rooms = [...floorplan.rooms, ...custom];
  roomsById.clear();
  slotsById.clear();
  for (const room of rooms) {
    roomsById.set(room.id, room);
    for (const slot of room.slots) slotsById.set(slot.id, { slot, room });
  }
  buildingMinX = Math.min(0, ...rooms.map((r) => r.rect.x));
}
setCustomRooms([]);

export const CORRIDOR_Z = (floorplan.corridor.z0 + floorplan.corridor.z1) / 2;

export interface P2 {
  x: number;
  z: number;
}

export interface DoorPoints {
  center: P2;
  /** 0.8 m inside the room. */
  inside: P2;
  /** On the corridor center line (or just outside the building for exterior doors). */
  outside: P2;
  door: Door;
}

export function doorPoints(room: Room, door: Door): DoorPoints {
  const { x, z, w, d } = room.rect;
  switch (door.side) {
    case 'north': {
      const cx = x + door.at;
      return {
        door,
        center: { x: cx, z },
        inside: { x: cx, z: z + 0.8 },
        outside: { x: cx, z: door.exterior ? z - 1.5 : CORRIDOR_Z },
      };
    }
    case 'south': {
      const cx = x + door.at;
      return {
        door,
        center: { x: cx, z: z + d },
        inside: { x: cx, z: z + d - 0.8 },
        outside: { x: cx, z: door.exterior ? z + d + 1.5 : CORRIDOR_Z },
      };
    }
    case 'west': {
      const cz = z + door.at;
      return { door, center: { x, z: cz }, inside: { x: x + 0.8, z: cz }, outside: { x: x - 1.5, z: cz } };
    }
    case 'east': {
      const cz = z + door.at;
      return {
        door,
        center: { x: x + w, z: cz },
        inside: { x: x + w - 0.8, z: cz },
        outside: { x: x + w + 1.5, z: cz },
      };
    }
  }
}

/** Interior doors (to the corridor) of a room. */
export function corridorDoors(room: Room): DoorPoints[] {
  return room.doors.filter((d) => !d.exterior).map((d) => doorPoints(room, d));
}

export function facingVector(deg: number): P2 {
  const r = (deg * Math.PI) / 180;
  return { x: Math.sin(r), z: Math.cos(r) };
}

export function roomCenter(room: Room): P2 {
  return { x: room.rect.x + room.rect.w / 2, z: room.rect.z + room.rect.d / 2 };
}

export function roomAt(p: P2): Room | undefined {
  return rooms.find(
    (r) => p.x >= r.rect.x && p.x <= r.rect.x + r.rect.w && p.z >= r.rect.z && p.z <= r.rect.z + r.rect.d,
  );
}
