import type { AgentEvent, Approval, Task, WorldState } from '@offivelle/protocol';

/**
 * The website's story of the sample day, as pure functions (tested without a browser): where each
 * moment of the day starts, where to jump for each scene, and the pace. story.ts plays it.
 */

/** The sample day as demo/day.json has it: setup events first, then the day. */
export interface Day {
  setupUntil: number;
  events: AgentEvent[];
}

/** Indexes into the day's events where each moment starts. */
export interface Beats {
  /** The owner's first message to the CEO: the CEO plans and hands the work out. */
  morning: number;
  /** The first task someone starts: the team at work. */
  team: number;
  /** Each request that waits for the owner's OK (the "wait" tool call before it). */
  requests: { at: number; agentId: string }[];
  /** The CEO's last turn: the day's wrap-up. */
  evening: number;
}

export function planBeats(day: Day): Beats {
  const { events, setupUntil } = day;
  const from = (pred: (e: AgentEvent) => boolean, fallback: number) => {
    const i = events.findIndex((e, n) => n >= setupUntil && pred(e));
    return i < 0 ? fallback : i;
  };
  const team = from(
    (e) => e.kind === 'task.state' && (e.data?.task as Task | undefined)?.status === 'running',
    setupUntil,
  );
  const requests: Beats['requests'] = [];
  events.forEach((e, i) => {
    if (i >= setupUntil && e.kind === 'tool.started' && e.activity === 'wait')
      requests.push({ at: i, agentId: e.agentId });
  });
  let evening = setupUntil;
  events.forEach((e, i) => {
    if (i >= setupUntil && e.kind === 'turn.started' && e.agentId === 'ceo') evening = i;
  });
  return { morning: setupUntil, team, requests, evening };
}

/**
 * Where the day should jump when the visitor reaches `scene` (1–8), or null to keep playing.
 * `cursor` is the next event to play; `waiting` whether a request is waiting for an OK right now.
 */
export function jumpFor(
  scene: number,
  cursor: number,
  beats: Beats,
  waiting: boolean,
  shown: (agentId: string) => boolean,
): number | null {
  const firstRequest = beats.requests.find((r) => shown(r.agentId));
  const outside = (start: number, end: number) => (cursor < start || cursor >= end ? start : null);
  switch (scene) {
    case 2:
      return outside(beats.morning, beats.team);
    case 3:
    case 4:
      return outside(beats.team, firstRequest?.at ?? beats.evening);
    case 5:
    case 7: {
      if (waiting) return null;
      // The next request of someone on screen (so the phone in scene 7 gets a new one after the
      // visitor approved scene 5's); after the last one, the first again.
      const next = beats.requests.find((r) => r.at >= cursor && shown(r.agentId)) ?? firstRequest;
      return next ? next.at : null;
    }
    case 8:
      return cursor < beats.evening ? beats.evening : null;
    default:
      return null;
  }
}

/** Real milliseconds per millisecond of the sample day: its 8 hours take about 12 minutes. */
const SPEED = 40;
const MIN_GAP_MS = 250;
const MAX_GAP_MS = 4000;
/** After someone says something, time to read it before the next thing happens. */
const READ_MS = 3600;
/** A request waits this long for the visitor's OK, then the owner "approves it from the phone". */
export const HOLD_MS = 60_000;
/** At the end of the day, a pause before the morning comes again. */
export const LOOP_PAUSE_MS = 8000;

function says(ev: AgentEvent): boolean {
  const chat = ev.data?.chat as { from?: string } | undefined;
  return ev.kind === 'message' && (chat?.from === 'agent' || chat?.from === 'colleague');
}

/** How long after `ev` the next event comes. */
export function gapAfter(ev: AgentEvent, next: AgentEvent): number {
  const gap = Math.min(MAX_GAP_MS, Math.max(MIN_GAP_MS, (next.ts - ev.ts) / SPEED));
  return says(ev) ? Math.max(gap, READ_MS) : gap;
}

/** The request waiting for the owner's OK (of someone on screen), if any. */
export function waitingRequest(world: WorldState): Approval | null {
  return (
    Object.values(world.approvals).find((a) => a.status === 'pending' && !!world.agents[a.requestedBy]) ??
    null
  );
}
