import type { AgentState, WorldState } from '@offivelle/protocol';
import { type P2, slotsById } from './floorplan.ts';

export type Pose = 'sit' | 'type' | 'stand' | 'wait' | 'rest' | 'off';

export interface Target {
  /** Stable identity of the destination; a change means "walk somewhere new". */
  key: string;
  slotId: string;
  roomId: string;
  pos: P2;
  facing: number;
  pose: Pose;
  /** Trips (anywhere but home) hold the agent for a minimum dwell after arrival. */
  trip: boolean;
}

/** Live per-agent motion state, shared by the director (reads) and the avatars (writes). */
export interface AgentRuntime {
  pos: P2;
  roomId: string | null;
  heading: number;
  path: P2[];
  targetKey: string | null;
  arrivedAt: number | null;
}

export const runtimes = new Map<string, AgentRuntime>();
export const targets = new Map<string, Target>();

const GROUPS = {
  queue: ['q-1', 'q-2', 'q-3', 'q-4', 'lob-1', 'lob-2'],
  lab: ['lab-1', 'lab-2'],
  mail: ['mail-1', 'mail-2'],
  library: ['kiosk-1', 'lib-1', 'lib-2', 'archive-1'],
  rest: ['brk-coffee', 'brk-1', 'brk-2', 'brk-3'],
} as const;
type Group = keyof typeof GROUPS;

const IDLE_TO_BREAK_MS = 60_000;
const TRIP_DWELL_MS = 4_000;

/** Only these signals send an agent on a trip; everything else plays at the desk. */
function desiredGroup(a: AgentState, now: number): Group | null {
  if (a.status === 'offline') return null;
  if (a.pendingPermission || a.status === 'waiting') return 'queue';
  if (a.status === 'working') {
    if (a.activity === 'test') return 'lab';
    if (a.tool?.target === 'push') return 'mail';
    if (a.activity === 'web') return 'library';
  }
  // The CEO waits for the owner in the CEO Office, not in the Break Room.
  if (a.status === 'idle' && now - a.lastEventAt > IDLE_TO_BREAK_MS && a.positionId !== 'ceo') return 'rest';
  return null;
}

function poseFor(a: AgentState, group: Group | null): Pose {
  if (a.status === 'offline') return 'off';
  if (group === 'queue') return 'wait';
  if (group === 'rest') return 'rest';
  if (group) return 'stand';
  return a.status === 'working' ? 'type' : 'sit';
}

function homeTarget(a: AgentState): Target | null {
  const ref = slotsById.get(a.deskSlotId);
  if (!ref) return null;
  return {
    key: `home:${ref.slot.id}`,
    slotId: ref.slot.id,
    roomId: ref.room.id,
    pos: { x: ref.slot.x, z: ref.slot.z },
    facing: ref.slot.facing,
    pose: poseFor(a, null),
    trip: false,
  };
}

/**
 * Decides where every agent should be, assigning shared spots (queue, lab benches,
 * mailroom, break room) first-come-first-served. Runs a few times a second.
 */
export function direct(world: WorldState, now: number): void {
  const claimed = new Set<string>();
  const agents = Object.values(world.agents).sort((a, b) => {
    const pa = a.pendingPermission?.since ?? Number.MAX_SAFE_INTEGER;
    const pb = b.pendingPermission?.since ?? Number.MAX_SAFE_INTEGER;
    return pa - pb || a.id.localeCompare(b.id);
  });

  for (const a of agents) {
    const home = homeTarget(a);
    if (!home) continue;
    const rt = runtimes.get(a.id);
    const current = targets.get(a.id);
    const group = desiredGroup(a, now);

    // Hold a trip for its minimum dwell, unless the agent now needs the owner (approval wins).
    if (current?.trip && group !== 'queue') {
      const arrived = rt?.targetKey === current.key ? rt.arrivedAt : null;
      const holding = arrived === null || now - arrived < TRIP_DWELL_MS;
      if (holding && !claimed.has(current.slotId)) {
        claimed.add(current.slotId);
        targets.set(a.id, current);
        continue;
      }
    }

    let target: Target = home;
    const free = group ? GROUPS[group].find((id) => !claimed.has(id)) : undefined;
    const ref = free ? slotsById.get(free) : undefined;
    if (group && ref) {
      claimed.add(ref.slot.id);
      target = {
        key: `${group}:${ref.slot.id}`,
        slotId: ref.slot.id,
        roomId: ref.room.id,
        pos: { x: ref.slot.x, z: ref.slot.z },
        facing: ref.slot.facing,
        pose: poseFor(a, group),
        trip: true,
      };
    }
    targets.set(a.id, target);
  }

  for (const id of targets.keys()) if (!world.agents[id]) targets.delete(id);
}
