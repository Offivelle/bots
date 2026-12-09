import type { AgentEvent, Approval, WorldState } from '@offivelle/protocol';
import { initialWorldState, reduce } from '@offivelle/world-core';
import { watchReactions } from '../state/reactions.ts';
import { worldStore } from '../state/worldStore.ts';
import { type Day, gapAfter, HOLD_MS, jumpFor, LOOP_PAUSE_MS, planBeats, waitingRequest } from './beats.ts';

/**
 * The website's office plays the web demo's sample day (demo/day.json, Northwind Coffee) through
 * the app's own reducer, like the demo does. The difference: the visitor's scroll directs it. When
 * a scene needs a moment of the day (the CEO handing out work, a request waiting for an OK, the
 * evening wrap-up) and the day is somewhere else, it jumps there; the people then walk to where
 * that moment needs them. A request waits until the visitor approves it (or a minute passes).
 */

export interface Story {
  /** The visitor reached scene 1–8. */
  scene(n: number): void;
  /** The visitor approved the waiting request (the page's Approve button, the phone). */
  approve(): void;
  /** Paused while the office can't be seen (the tab is hidden). */
  pause(paused: boolean): void;
  stop(): void;
}

/**
 * Plays the day into the app's world store. `keep` picks who is shown (phones show fewer people);
 * the others still work in the day's events, out of sight. `onRequest` hears when a request starts
 * or stops waiting.
 */
export function startStory(opts: {
  day: Day;
  keep?: (agentId: string) => boolean;
  onRequest?: (approval: Approval | null) => void;
}): Story {
  const keep = opts.keep ?? (() => true);
  const day = opts.day;
  const beats = planBeats(day);
  let full = initialWorldState();
  let feed: AgentEvent[] = [];
  let cursor = 0;
  let timer: number | undefined;
  let holdTimer: number | undefined;
  /** Stopped at a request's answer, waiting for the OK. */
  let held = false;
  /** The OK came: the answer may play. */
  let ok = false;
  let paused = false;
  let stopped = false;
  let wanted = 1;
  let request: string | null = null;
  let stopReactions = watchReactions();

  const visible = (world: WorldState): WorldState => ({
    ...world,
    agents: Object.fromEntries(Object.entries(world.agents).filter(([id]) => keep(id))),
  });

  const publish = () => {
    const world = visible(full);
    worldStore.setState({ world, feed: feed.slice(-150), connection: 'live' });
    const waiting = waitingRequest(world);
    if ((waiting?.id ?? null) !== request) {
      request = waiting?.id ?? null;
      opts.onRequest?.(waiting);
    }
  };

  /** Everything before event `index`, as if it had all just happened. */
  const jump = (index: number) => {
    window.clearTimeout(timer);
    window.clearTimeout(holdTimer);
    held = false;
    ok = false;
    const now = Date.now();
    let state = initialWorldState();
    const done: AgentEvent[] = [];
    for (const ev of day.events.slice(0, index)) {
      const live = { ...ev, ts: now };
      state = reduce(state, live);
      done.push(live);
    }
    full = state;
    feed = done.slice(-150);
    cursor = index;
    // A jump is not news: no speech bubbles for what was skipped.
    stopReactions();
    publish();
    stopReactions = watchReactions();
    schedule(900);
  };

  const step = () => {
    if (stopped || paused) return;
    const ev = day.events[cursor];
    if (!ev) {
      timer = window.setTimeout(() => jump(day.setupUntil), LOOP_PAUSE_MS);
      return;
    }
    // The owner's OK comes from the visitor: wait for it.
    if (ev.kind === 'approval.resolved') {
      if (!ok) {
        if (!held) {
          held = true;
          holdTimer = window.setTimeout(() => approve(), HOLD_MS);
        }
        return;
      }
      held = false;
      ok = false;
      window.clearTimeout(holdTimer);
    }
    const live = { ...ev, ts: Date.now() };
    full = reduce(full, live);
    feed = [...feed, live].slice(-150);
    cursor += 1;
    publish();
    const next = day.events[cursor];
    schedule(next ? gapAfter(ev, next) : 0);
  };

  const schedule = (ms: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(step, ms);
  };

  /** The OK for the waiting request: its answer plays now (or as soon as the day gets there). */
  const approve = () => {
    if (!held && request === null) return;
    ok = true;
    if (!held) return;
    window.clearTimeout(timer);
    step();
  };

  const direct = () => {
    const target = jumpFor(wanted, cursor, beats, held || request !== null, keep);
    if (target !== null) jump(target);
  };

  jump(day.setupUntil);

  return {
    scene(n) {
      if (n === wanted) return;
      wanted = n;
      direct();
    },
    approve,
    pause(p) {
      if (p === paused) return;
      paused = p;
      if (!p && (!held || ok)) schedule(400);
    },
    stop() {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(holdTimer);
      stopReactions();
    },
  };
}
