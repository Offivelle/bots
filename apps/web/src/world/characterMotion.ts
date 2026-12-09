import type { P2 } from './floorplan.ts';

/** Exponential response: identical turning/blending at 30, 60, or 120 fps. */
export const response = (rate: number, dt: number) => 1 - Math.exp(-rate * Math.max(0, dt));

export function turnToward(from: number, to: number, dt: number, rate = 9): number {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return from + delta * response(rate, dt);
}

/** Spend the whole movement budget across waypoints, avoiding a pause at every corner. */
export function advancePath(pos: P2, path: P2[], budget: number) {
  let position = { ...pos };
  let consumed = 0;
  let traveled = 0;
  let heading: number | null = null;
  let remaining = Math.max(0, budget);
  while (consumed < path.length) {
    const next = path[consumed];
    if (!next) break;
    const dx = next.x - position.x;
    const dz = next.z - position.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-8) {
      consumed++;
      continue;
    }
    if (remaining <= 0) break;
    heading = (Math.atan2(dx, dz) * 180) / Math.PI;
    const step = Math.min(remaining, length);
    position = { x: position.x + (dx / length) * step, z: position.z + (dz / length) * step };
    remaining -= step;
    traveled += step;
    if (step < length) break;
    position = { ...next };
    consumed++;
  }
  return { pos: position, consumed, traveled, heading };
}
