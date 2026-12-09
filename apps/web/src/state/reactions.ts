import type { WorldState } from '@offivelle/protocol';
import { createStore } from 'zustand/vanilla';
import { bubbleMs, newEvents, type Reaction, reactionsFor } from './reactionRules.ts';
import { settingsStore } from './settings.ts';
import { worldStore } from './worldStore.ts';

/**
 * Life in the office: what agents say floats over their heads for a few seconds, and a finished
 * task gets a small celebration (confetti, a wave and a notice). Only real events — nothing is
 * made up — and only new ones: history loaded at start or a replay jump stays quiet.
 */

export interface Bubble {
  /** Changes with every new bubble, so the same agent's next line animates in again. */
  key: number;
  text: string;
  /** A colleague they are talking to (their name), or absent when they talk to you. */
  to?: string;
  /** They are asking you something. */
  ask?: boolean;
  until: number;
}

export interface Cheer {
  key: number;
  until: number;
  /** Confetti too (a finished task); a greeting is just the arms up. */
  confetti: boolean;
}

export interface Toast {
  key: number;
  agentId: string;
  name: string;
  title: string;
  /** Their summary, short. */
  result?: string;
  /**
   * A safety notice instead of finished work: a new phone or browser signed in (its name and how),
   * or an agent paused for asking too often.
   */
  notice?: { kind: 'device' | 'flood'; name: string; via?: string; agentId?: string };
}

export interface ReactionsState {
  bubbles: Record<string, Bubble>;
  cheers: Record<string, Cheer>;
  toasts: Toast[];
}

export const reactionsStore = createStore<ReactionsState>(() => ({ bubbles: {}, cheers: {}, toasts: [] }));

const CHEER_MS = 3200;
const TOAST_MS = 9000;
/** Safety notices stay longer: the owner should see them. */
const NOTICE_MS = 30_000;
let counter = 0;

export function dismissToast(key: number): void {
  reactionsStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.key !== key) }));
}

function show(reactions: Reaction[], world: WorldState) {
  const { bubbles: wantBubbles, celebrations } = settingsStore.getState();
  const now = Date.now();
  const s = reactionsStore.getState();
  const bubbles = { ...s.bubbles };
  const cheers = { ...s.cheers };
  const toasts = [...s.toasts];
  const celebrated = new Set<string>();
  for (const r of reactions) {
    if (r.kind === 'notice') {
      // Always shown (not a celebration): the owner may want to sign it out.
      const key = ++counter;
      toasts.push({
        key,
        agentId: r.agentId ?? '',
        name: '',
        title: '',
        notice: {
          kind: r.notice,
          name: r.name,
          ...(r.via ? { via: r.via } : {}),
          ...(r.agentId ? { agentId: r.agentId } : {}),
        },
      });
      setTimeout(() => dismissToast(key), NOTICE_MS);
    } else if (r.kind === 'bubble') {
      if (!wantBubbles) continue;
      bubbles[r.agentId] = {
        key: ++counter,
        text: r.text,
        ...(r.to ? { to: r.to } : {}),
        ...(r.ask ? { ask: true } : {}),
        until: now + bubbleMs(r.text),
      };
    } else if (celebrations && !celebrated.has(r.taskId)) {
      celebrated.add(r.taskId);
      cheers[r.agentId] = { key: ++counter, until: now + CHEER_MS, confetti: true };
      toasts.push({
        key: counter,
        agentId: r.agentId,
        name: world.agents[r.agentId]?.name ?? 'Someone',
        title: r.title,
        ...(r.result ? { result: r.result } : {}),
      });
      const key = counter;
      setTimeout(() => dismissToast(key), TOAST_MS);
    }
  }
  reactionsStore.setState({ bubbles, cheers, toasts: toasts.slice(-3) });
}

/** Words over someone's head, and with `wave` their arms up — e.g. the CEO's morning greeting. */
export function say(agentId: string, text: string, opts: { wave?: boolean } = {}): void {
  const now = Date.now();
  const show = settingsStore.getState().bubbles;
  reactionsStore.setState((s) => ({
    bubbles: show
      ? { ...s.bubbles, [agentId]: { key: ++counter, text, until: now + bubbleMs(text) } }
      : s.bubbles,
    cheers: opts.wave
      ? { ...s.cheers, [agentId]: { key: ++counter, until: now + CHEER_MS, confetti: false } }
      : s.cheers,
  }));
}

/** Clears bubbles and cheers whose time is up. */
function sweep() {
  const now = Date.now();
  const s = reactionsStore.getState();
  const live = <T extends { until: number }>(all: Record<string, T>) =>
    Object.fromEntries(Object.entries(all).filter(([, v]) => v.until > now));
  const bubbles = live(s.bubbles);
  const cheers = live(s.cheers);
  if (
    Object.keys(bubbles).length !== Object.keys(s.bubbles).length ||
    Object.keys(cheers).length !== Object.keys(s.cheers).length
  ) {
    reactionsStore.setState({ bubbles, cheers });
  }
}

/** Starts watching the world for things to show; returns the stop function. */
export function watchReactions(): () => void {
  let last = 0;
  const stop = worldStore.subscribe((s, prev) => {
    if (s.feed === prev.feed) return;
    const next = newEvents(s.feed, last);
    last = next.last;
    if (next.fresh.length > 0) {
      const reactions = reactionsFor(next.fresh, s.world);
      if (reactions.length > 0) show(reactions, s.world);
    }
  });
  last = worldStore.getState().feed.at(-1)?.seq ?? 0;
  const timer = setInterval(sweep, 500);
  return () => {
    stop();
    clearInterval(timer);
  };
}
