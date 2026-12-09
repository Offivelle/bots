import { corridorDoors, type P2, roomsById } from './floorplan.ts';

const dist = (a: P2, b: P2) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Waypoint routing for the greybox: rooms connect only through the corridor, so a trip is
 * door → corridor → door. Replaced by a recast navmesh + crowd in Milestone 4.
 */
export function planPath(from: P2, fromRoomId: string | null, to: P2, toRoomId: string): P2[] {
  if (fromRoomId === toRoomId) return [to];

  const path: P2[] = [];
  const fromRoom = fromRoomId ? roomsById.get(fromRoomId) : undefined;
  const toRoom = roomsById.get(toRoomId);

  if (fromRoom) {
    // Leave by the door that makes the whole trip shortest (rooms like Sales have two).
    const cost = (d: { inside: P2; outside: P2 }) => dist(from, d.inside) + dist(d.outside, to);
    const exit = corridorDoors(fromRoom).sort((a, b) => cost(a) - cost(b))[0];
    if (exit) path.push(exit.inside, exit.outside);
  }
  if (toRoom) {
    const entrances = corridorDoors(toRoom);
    const entrance = entrances.sort((a, b) => dist(a.inside, to) - dist(b.inside, to))[0];
    if (entrance) path.push(entrance.outside, entrance.inside);
  }
  path.push(to);
  return path;
}

export function pathLength(start: P2, path: P2[]): number {
  let len = 0;
  let prev = start;
  for (const p of path) {
    len += dist(prev, p);
    prev = p;
  }
  return len;
}
