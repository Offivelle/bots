import type { AgentEvent } from '@offivelle/protocol';
import { initialWorldState, reduce } from '@offivelle/world-core';
import { createStore } from 'zustand/vanilla';
import type { ChatLine } from '../net/api.ts';
import { applyEvents, applySnapshot, worldStore } from '../state/worldStore.ts';

/**
 * Plays the sample day (scripts/demo/make-day.ts) into the world as if it were live: the same
 * reducer, each event stamped "now" as it arrives, the day sped up and looped.
 */

/** Minutes of the day per second on screen: the 8-hour day takes about 4 minutes. */
const SPEED = 120;
/** Quiet stretches are skipped: never wait longer than this between two events. */
const MAX_GAP_MS = 2500;
const MIN_GAP_MS = 120;
const LOOP_PAUSE_MS = 8000;
/** A request waits this long for the owner's OK: long enough to watch them walk to the front desk. */
const APPROVAL_HOLD_MS = 12_000;

interface DemoState {
  /** Everyone's chat so far today (the demo has no daemon to ask). */
  chats: Record<string, ChatLine[]>;
  /** Everyone's events so far today: what their Screen tells as a story. */
  stories: Record<string, AgentEvent[]>;
}

export const demoStore = createStore<DemoState>(() => ({ chats: {}, stories: {} }));

/** What the real app's service answers for an agent's Screen: its events so far, oldest first. */
export function demoStory(agentId: string): { events: AgentEvent[]; busy: boolean } {
  return { events: demoStore.getState().stories[agentId] ?? [], busy: false };
}

/** Where an agent's sample files are (the demo's own folder of what its people "made"). */
export function demoFiles(agentId: string): string {
  return `${import.meta.env.BASE_URL}demo-files/${encodeURIComponent(agentId)}/`;
}

function remember(ev: AgentEvent) {
  if (ev.agentId) {
    demoStore.setState((s) => ({
      stories: { ...s.stories, [ev.agentId]: [...(s.stories[ev.agentId] ?? []), ev].slice(-400) },
    }));
  }
  const chat = ev.data?.chat as { from?: ChatLine['from']; name?: string; content?: string } | undefined;
  if (ev.kind !== 'message' || !chat?.from || !chat.content) return;
  const line: ChatLine = {
    seq: ev.seq,
    ts: ev.ts,
    from: chat.from,
    content: chat.content,
    ...(chat.name ? { name: chat.name } : {}),
  };
  demoStore.setState((s) => ({
    chats: { ...s.chats, [ev.agentId]: [...(s.chats[ev.agentId] ?? []), line] },
  }));
}

export function startDemo(): () => void {
  let stopped = false;
  let timer: number | undefined;
  void import('./day.json').then(({ default: day }) => {
    const events = day.events as AgentEvent[];
    const setup = events.slice(0, day.setupUntil);
    const rest = events.slice(day.setupUntil);
    const start = () => {
      if (stopped) return;
      // Everyone starts the day fresh (their last sign of life is "now").
      const now = Date.now();
      let state = initialWorldState();
      for (const ev of setup) state = reduce(state, { ...ev, ts: now });
      demoStore.setState({ chats: {}, stories: {} });
      applySnapshot(state, []);
      worldStore.setState({ connection: 'live' });
      let i = 0;
      const next = () => {
        if (stopped) return;
        const ev = rest[i];
        if (!ev) {
          timer = window.setTimeout(start, LOOP_PAUSE_MS);
          return;
        }
        const live = { ...ev, ts: Date.now() };
        applyEvents([live]);
        remember(live);
        i += 1;
        const after = rest[i];
        const gap = after ? Math.min(MAX_GAP_MS, Math.max(MIN_GAP_MS, (after.ts - ev.ts) / SPEED)) : 0;
        timer = window.setTimeout(next, after?.kind === 'approval.resolved' ? APPROVAL_HOLD_MS : gap);
      };
      timer = window.setTimeout(next, 1500);
    };
    start();
  });
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}
