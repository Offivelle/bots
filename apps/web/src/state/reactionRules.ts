import type { AgentEvent, Task, WorldState } from '@offivelle/protocol';
import { sentencesOf, speakable } from '../hud/ear.ts';

/**
 * Which new events become life in the office (pure, so it is tested without a browser): what an
 * agent says floats over their head, and a finished task is celebrated.
 */

export type Reaction =
  | { kind: 'bubble'; agentId: string; text: string; to?: string; ask?: boolean }
  | { kind: 'done'; agentId: string; taskId: string; title: string; result?: string }
  /** A safety notice for the owner: a new phone or browser signed in, or an agent paused for asking too often. */
  | { kind: 'notice'; notice: 'device' | 'flood'; name: string; via?: string; agentId?: string };

const MAX_BUBBLE = 110;

/** The first sentence (or the start of it), as plain words. */
export function bubbleText(markdown: string): string {
  const plain = speakable(markdown)
    .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, '')
    .trim();
  const first = sentencesOf(plain)[0] ?? plain;
  if (first.length <= MAX_BUBBLE) return first;
  const cut = first.lastIndexOf(' ', MAX_BUBBLE - 1);
  return `${first.slice(0, cut > 40 ? cut : MAX_BUBBLE - 1).replace(/[,;:]$/, '')}…`;
}

/** How long a line stays up: long enough to read it. */
export const bubbleMs = (text: string) => Math.min(9000, Math.max(4500, 3000 + text.length * 50));

interface Chat {
  from?: string;
  name?: string;
  content?: string;
}

/** What new events should show. `world` is the state after them (for names and tasks). */
export function reactionsFor(events: readonly AgentEvent[], world: WorldState): Reaction[] {
  const out: Reaction[] = [];
  const byName = new Map(Object.values(world.agents).map((a) => [a.name, a.id]));
  for (const ev of events) {
    if (ev.kind === 'message') {
      const chat = ev.data?.chat as Chat | undefined;
      if (!chat?.content) continue;
      // Problems ("I couldn't finish that", stopped, interrupted) stay in the chat, not over heads.
      if (ev.data?.retry || /^[⚠⏹]/u.test(chat.content)) continue;
      if (chat.from === 'agent') {
        const text = bubbleText(chat.content);
        if (text)
          out.push({ kind: 'bubble', agentId: ev.agentId, text, ...(ev.data?.ask ? { ask: true } : {}) });
      } else if (chat.from === 'colleague' && chat.name) {
        // A colleague talks to this agent: the words float over the one who said them.
        const from = byName.get(chat.name);
        const to = world.agents[ev.agentId]?.name;
        if (!from || from === ev.agentId) continue;
        const task = ev.taskId ? world.tasks[ev.taskId] : undefined;
        const text = task ? bubbleText(`Could you take this: ${task.title}`) : bubbleText(chat.content);
        if (text) out.push({ kind: 'bubble', agentId: from, text, ...(to ? { to } : {}) });
      }
    } else if (ev.kind === 'alert' && ev.data?.notice === 'device') {
      const device = ev.data.device as { name?: string; via?: string } | undefined;
      if (device?.name)
        out.push({ kind: 'notice', notice: 'device', name: device.name, via: device.via ?? '' });
    } else if (ev.kind === 'alert' && ev.data?.notice === 'flood') {
      const name = world.agents[ev.agentId]?.name;
      if (name) out.push({ kind: 'notice', notice: 'flood', name, agentId: ev.agentId });
    } else if (ev.kind === 'task.state') {
      const task = ev.data?.task as Task | undefined;
      if (task?.status !== 'done') continue;
      out.push({
        kind: 'done',
        agentId: task.assigneeId,
        taskId: task.id,
        title: task.title,
        ...(task.result ? { result: bubbleText(task.result) } : {}),
      });
    }
  }
  return out;
}

/** More new events than this at once is a jump (a replay seek), not life: stay quiet. */
const JUMP = 40;

/** Picks the new events from a feed, remembering where it was. */
export function newEvents(feed: readonly AgentEvent[], last: number): { fresh: AgentEvent[]; last: number } {
  const top = feed.at(-1)?.seq ?? 0;
  // First look, or the feed went back in time (a replay started or rewound): nothing is new.
  if (last === 0 || top < last) return { fresh: [], last: top };
  const fresh = feed.filter((e) => e.seq > last);
  return { fresh: fresh.length > JUMP ? [] : fresh, last: top };
}
