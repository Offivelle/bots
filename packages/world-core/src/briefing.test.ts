import type { AgentEvent, NewAgentEvent, Task } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { briefing } from './briefing.ts';
import { initialWorldState, reduce } from './reducer.ts';

let seq = 0;
const stamp = (e: NewAgentEvent): AgentEvent => {
  seq += 1;
  return { v: 1, id: `e${seq}`, seq, ts: 1_000 + seq, ...e };
};
const hire = (id: string, name: string, role: string) =>
  stamp({
    source: 'user',
    kind: 'agent.registered',
    agentId: id,
    data: {
      name,
      role,
      kind: 'managed',
      provider: 'claude',
      departmentId: 'x',
      homeRoomId: 'x',
      deskSlotId: 'x',
    },
  });
const task = (t: Partial<Task> & Pick<Task, 'id' | 'status' | 'assigneeId'>) =>
  stamp({
    source: 'daemon',
    kind: 'task.state',
    agentId: t.assigneeId,
    taskId: t.id,
    data: { task: { title: t.id, createdBy: 'owner', createdAt: seq, updatedAt: seq, ...t } },
  });
const chat = (agentId: string, from: string, content: string, ask = false) =>
  stamp({
    source: 'daemon',
    kind: 'message',
    agentId,
    data: { chat: { from, content }, ...(ask ? { ask: true } : {}) },
  });

describe('the morning briefing', () => {
  it('sums up what happened since the last visit — and nothing from before it', () => {
    seq = 0;
    const before = [hire('ceo', 'Dana', 'CEO'), task({ id: 'old', status: 'done', assigneeId: 'ceo' })];
    const since = seq;
    const after = [
      hire('kenji', 'Kenji', 'World Engineer'),
      task({ id: 'launch', title: '**Launch** post', status: 'running', assigneeId: 'kenji' }),
      task({
        id: 'launch',
        title: '**Launch** post',
        status: 'done',
        assigneeId: 'kenji',
        result: '🎉 Draft is in `posts/launch.md`.',
        files: ['posts/launch.md'],
      }),
      task({ id: 'retry', status: 'failed', assigneeId: 'kenji', result: 'timeout' }),
      task({ id: 'retry', status: 'done', assigneeId: 'kenji' }),
      task({ id: 'broken', status: 'failed', assigneeId: 'ceo', result: 'The site was down' }),
      chat('ceo', 'agent', '❓ Should we post on **Monday** or Tuesday?', true),
      chat('kenji', 'agent', 'Which color for the button?', true),
      chat('kenji', 'owner', 'Blue.'),
      stamp({ source: 'daemon', kind: 'turn.ended', agentId: 'kenji' }),
      stamp({ source: 'daemon', kind: 'turn.ended', agentId: 'kenji' }),
      stamp({ source: 'daemon', kind: 'turn.ended', agentId: 'ceo' }),
    ];
    const state = [...before, ...after].reduce(reduce, initialWorldState());
    const b = briefing([...before, ...after], state, since);

    expect(b.sinceAt).toBe(after[0]?.ts);
    expect(b.until).toBe(seq);
    expect(b.hired).toEqual([{ agentId: 'kenji', name: 'Kenji', role: 'World Engineer' }]);
    // Newest first; a task that failed and then finished counts as finished.
    expect(b.doneCount).toBe(2);
    expect(b.done.map((t) => t.taskId)).toEqual(['retry', 'launch']);
    expect(b.done[1]).toEqual({
      taskId: 'launch',
      title: 'Launch post',
      agentId: 'kenji',
      name: 'Kenji',
      result: 'Draft is in posts/launch.md.',
      files: 1,
    });
    expect(b.failed).toEqual([
      { taskId: 'broken', title: 'broken', agentId: 'ceo', name: 'Dana', result: 'The site was down' },
    ]);
    // Kenji's question was answered in the chat; Dana's is still open.
    expect(b.questions).toEqual([
      { agentId: 'ceo', name: 'Dana', text: 'Should we post on Monday or Tuesday?', at: after[6]?.ts },
    ]);
    expect(b.busiest).toEqual({ agentId: 'kenji', name: 'Kenji', turns: 2 });
    expect(b.waiting).toBe(0);
  });

  it('is empty when nothing happened', () => {
    const b = briefing([], initialWorldState(), 42);
    expect(b).toMatchObject({ since: 42, until: 42, sinceAt: null, doneCount: 0, failedCount: 0 });
    expect(b.questions).toEqual([]);
    expect(b.busiest).toBeUndefined();
  });
});
