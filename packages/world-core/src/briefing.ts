import type {
  AgentEvent,
  Briefing,
  BriefingQuestion,
  BriefingTask,
  Task,
  WorldState,
} from '@offivelle/protocol';
import { truncate } from './redact.ts';
import { pendingApprovals } from './reducer.ts';

/** The only kinds of events a briefing reads. */
export const BRIEFING_KINDS = ['task.state', 'message', 'agent.registered', 'turn.ended'] as const;

/** How many finished or failed tasks are listed (the counts include all of them). */
const LIST = 3;

/** Markdown and emoji out, one short line. */
function plain(text: string, max: number): string {
  return truncate(
    text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`#>|~]/g, '')
      .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, '')
      .trim(),
    max,
  );
}

interface Chat {
  from?: string;
  content?: string;
}

/**
 * Builds a briefing one event at a time, so the daemon can read a long log in pages without
 * holding it all. `since` is the last seq the owner saw.
 */
export class BriefingBuilder {
  private readonly done = new Map<string, Task>();
  private readonly failed = new Map<string, Task>();
  private readonly questions = new Map<string, Omit<BriefingQuestion, 'name'>>();
  private readonly hired: Array<{ agentId: string; name: string; role: string }> = [];
  private readonly turns = new Map<string, number>();
  private first: number | null = null;
  private last: number;

  constructor(private readonly since: number) {
    this.last = since;
  }

  add(ev: AgentEvent): void {
    if (ev.seq <= this.since) return;
    this.first ??= ev.ts;
    this.last = ev.seq;
    if (ev.kind === 'task.state') {
      const task = ev.data?.task as Task | undefined;
      if (!task) return;
      // A task's latest state wins (one that failed and then finished counts as finished).
      this.done.delete(task.id);
      this.failed.delete(task.id);
      if (task.status === 'done') this.done.set(task.id, task);
      else if (task.status === 'failed') this.failed.set(task.id, task);
    } else if (ev.kind === 'message') {
      const chat = ev.data?.chat as Chat | undefined;
      // The owner answered in this agent's chat: their questions are answered.
      if (chat?.from === 'owner') this.questions.delete(ev.agentId);
      else if (chat?.from === 'agent' && ev.data?.ask && chat.content)
        this.questions.set(ev.agentId, { agentId: ev.agentId, text: plain(chat.content, 160), at: ev.ts });
    } else if (ev.kind === 'agent.registered' && ev.data?.kind === 'managed') {
      this.hired.push({
        agentId: ev.agentId,
        name: String(ev.data.name ?? ev.agentId),
        role: String(ev.data.role ?? ''),
      });
    } else if (ev.kind === 'turn.ended') {
      this.turns.set(ev.agentId, (this.turns.get(ev.agentId) ?? 0) + 1);
    }
  }

  result(state: WorldState): Briefing {
    const name = (id: string) => state.agents[id]?.name ?? id;
    const row = (t: Task): BriefingTask => ({
      taskId: t.id,
      title: plain(t.title, 120),
      agentId: t.assigneeId,
      name: name(t.assigneeId),
      ...(t.result ? { result: plain(t.result, 180) } : {}),
      ...(t.files?.length ? { files: t.files.length } : {}),
    });
    const newest = (m: Map<string, Task>) =>
      [...m.values()]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, LIST)
        .map(row);
    let busiest: Briefing['busiest'];
    for (const [agentId, turns] of this.turns) {
      if (!busiest || turns > busiest.turns) busiest = { agentId, name: name(agentId), turns };
    }
    return {
      since: this.since,
      until: this.last,
      sinceAt: this.first,
      done: newest(this.done),
      doneCount: this.done.size,
      failed: newest(this.failed),
      failedCount: this.failed.size,
      questions: [...this.questions.values()]
        .sort((a, b) => b.at - a.at)
        .map((q) => ({ ...q, name: name(q.agentId) })),
      hired: this.hired.map((h) => ({ ...h, name: state.agents[h.agentId]?.name ?? h.name })),
      waiting: pendingApprovals(state),
      ...(busiest && busiest.turns > 1 ? { busiest } : {}),
    };
  }
}

/** A briefing from a list of events (the daemon pages through its log with BriefingBuilder). */
export function briefing(events: Iterable<AgentEvent>, state: WorldState, since: number): Briefing {
  const b = new BriefingBuilder(since);
  for (const ev of events) b.add(ev);
  return b.result(state);
}
