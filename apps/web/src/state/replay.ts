import type { AgentEvent, WorldState } from '@offivelle/protocol';
import { initialWorldState, reduce } from '@offivelle/world-core';
import { runtimes } from '../world/director.ts';
import { worldStore } from './worldStore.ts';

const PAGE = 5000;
const CHECKPOINT_EVERY = 250;
const FEED_MAX = 150;
/** Quiet stretches longer than this (in replay time) are skipped. */
const MAX_GAP_MS = 1500;

let events: AgentEvent[] = [];
/** Folded state every CHECKPOINT_EVERY events: index i → state after events[0 .. i*N). */
let checkpoints: WorldState[] = [];
let timer: number | undefined;

async function fetchAll(): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  let since = 0;
  for (;;) {
    const res = await fetch(`/v1/events?since=${since}&limit=${PAGE}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`couldn't load the history (${res.status})`);
    const page = (await res.json()) as AgentEvent[];
    out.push(...page);
    if (page.length < PAGE) return out;
    since = page.at(-1)?.seq ?? since;
  }
}

function stateAt(index: number): WorldState {
  const cp = Math.min(Math.floor(index / CHECKPOINT_EVERY), checkpoints.length - 1);
  let state = checkpoints[cp] ?? initialWorldState();
  for (let i = cp * CHECKPOINT_EVERY; i < index; i++) {
    const ev = events[i];
    if (ev) state = reduce(state, ev);
  }
  return state;
}

/** Number of events with seq ≤ `seq`. */
function countUpTo(seq: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((events[mid]?.seq ?? 0) <= seq) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Show the world as it was right after event `seq`. */
export function seekReplay(seq: number, jump = true): void {
  const r = worldStore.getState().replay;
  if (!r) return;
  const n = countUpTo(seq);
  const world = stateAt(n);
  const feed = events.slice(Math.max(0, n - FEED_MAX), n);
  // A jump puts everyone straight where they were; playback lets them walk.
  if (jump) runtimes.clear();
  worldStore.setState({ world, feed, replay: { ...r, seq: events[n - 1]?.seq ?? r.first } });
}

/** Enter replay: load the whole history and start at its beginning. */
export async function startReplay(): Promise<void> {
  const s = worldStore.getState();
  if (s.replay) return;
  worldStore.setState({
    live: { world: s.world, feed: s.feed },
    replay: { seq: s.world.seq, first: 0, last: s.world.seq, playing: false, speed: 8, loading: true },
  });
  try {
    events = await fetchAll();
  } catch (err) {
    stopReplay();
    throw err;
  }
  checkpoints = [initialWorldState()];
  let state = checkpoints[0] as WorldState;
  events.forEach((ev, i) => {
    state = reduce(state, ev);
    if ((i + 1) % CHECKPOINT_EVERY === 0) checkpoints.push(state);
  });
  const first = events[0]?.seq ?? 0;
  const live = worldStore.getState().live;
  worldStore.setState({
    replay: {
      seq: first,
      first,
      last: live?.world.seq ?? state.seq,
      playing: false,
      speed: 8,
      loading: false,
    },
  });
  seekReplay(first);
}

export function setReplaySpeed(speed: number): void {
  const r = worldStore.getState().replay;
  if (r) worldStore.setState({ replay: { ...r, speed } });
}

/** Play forward in (sped-up) event time; quiet stretches are skipped. */
export function playReplay(playing: boolean): void {
  const r = worldStore.getState().replay;
  if (!r) return;
  window.clearTimeout(timer);
  worldStore.setState({ replay: { ...r, playing } });
  if (!playing) return;
  const step = () => {
    const cur = worldStore.getState().replay;
    if (!cur?.playing) return;
    const n = countUpTo(cur.seq);
    const next = events[n];
    if (!next) {
      worldStore.setState({ replay: { ...cur, playing: false } });
      return;
    }
    seekReplay(next.seq, false);
    const after = events[n + 1];
    const gap = after ? Math.min(MAX_GAP_MS, Math.max(0, after.ts - next.ts)) : 0;
    timer = window.setTimeout(step, Math.max(16, gap / cur.speed));
  };
  step();
}

/** Back to the live world, exactly as it is now. */
export function stopReplay(): void {
  window.clearTimeout(timer);
  const { live } = worldStore.getState();
  runtimes.clear();
  worldStore.setState({
    replay: null,
    live: null,
    ...(live ? { world: live.world, feed: live.feed } : {}),
  });
  events = [];
  checkpoints = [];
}

/** Seqs of the loaded history's events from `fromTs` on, oldest first (for the timelapse). */
export function replaySeqsSince(fromTs: number): number[] {
  return events.filter((e) => e.ts >= fromTs).map((e) => e.seq);
}

/** Timestamp of an event seq in the loaded history (for the time label). */
export function replayTime(seq: number): number | null {
  const n = countUpTo(seq);
  return events[n - 1]?.ts ?? null;
}

/** Event density along the timeline: `buckets` counts of work, talk and attention events. */
export function replayDensity(buckets: number): Array<{ work: number; talk: number; alert: number }> {
  const out = Array.from({ length: buckets }, () => ({ work: 0, talk: 0, alert: 0 }));
  const first = events[0]?.seq ?? 0;
  const last = events.at(-1)?.seq ?? 1;
  const span = Math.max(1, last - first);
  for (const ev of events) {
    const b = out[Math.min(buckets - 1, Math.floor(((ev.seq - first) / span) * buckets))];
    if (!b) continue;
    if (ev.kind === 'tool.started' || ev.kind === 'task.state') b.work++;
    else if (ev.kind === 'message') b.talk++;
    else if (ev.kind === 'alert' || ev.kind === 'approval.created' || ev.kind === 'permission.requested')
      b.alert++;
  }
  return out;
}
