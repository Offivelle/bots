import type { AgentEvent, AgentState, Task, WorldState } from '@offivelle/protocol';
import { initialWorldState } from '@offivelle/world-core';
import { describe, expect, it } from 'vitest';
import { bubbleMs, bubbleText, newEvents, reactionsFor } from './reactionRules.ts';

let seq = 0;
const ev = (e: Partial<AgentEvent> & Pick<AgentEvent, 'kind' | 'agentId'>): AgentEvent => ({
  v: 1,
  id: `e${++seq}`,
  seq,
  ts: Date.now(),
  source: 'daemon',
  ...e,
});
const say = (agentId: string, chat: Record<string, unknown>, extra: Partial<AgentEvent> = {}) =>
  ev({ kind: 'message', agentId, data: { chat }, ...extra });

function world(): WorldState {
  const w = initialWorldState();
  const agent = (id: string, name: string) => ({ id, name }) as AgentState;
  w.agents = { ceo: agent('ceo', 'Dana'), kenji: agent('kenji', 'Kenji') };
  return w;
}

describe('speech bubbles', () => {
  it('shows the first sentence of a reply as plain words', () => {
    expect(bubbleText('**Done!** I wrote `plan.md` with [three steps](https://x.io). More below.')).toBe(
      'Done!',
    );
    expect(bubbleText('🎉 The launch plan is ready, see the vault')).toBe(
      'The launch plan is ready, see the vault',
    );
  });

  it('cuts a long line at a word, and keeps it up long enough to read', () => {
    const long = bubbleText(`I looked at ${'every single competitor '.repeat(10)}today`);
    expect(long.length).toBeLessThanOrEqual(110);
    expect(long.endsWith('…')).toBe(true);
    expect(long).not.toMatch(/ …$/);
    expect(bubbleMs('Hi')).toBe(4500);
    expect(bubbleMs('x'.repeat(500))).toBe(9000);
  });

  it('floats an agent’s words over them, and a colleague’s over the one who said them', () => {
    const w = world();
    const r = reactionsFor(
      [
        say('ceo', { from: 'agent', content: 'Kenji is on it. I will tell you when it lands.' }),
        say(
          'ceo',
          { from: 'agent', content: '❓ Which color?' },
          { data: { chat: { from: 'agent', content: '❓ Which color?' }, ask: true } },
        ),
        say('kenji', { from: 'colleague', name: 'Dana', content: 'Please check the build.' }),
      ],
      w,
    );
    expect(r).toEqual([
      { kind: 'bubble', agentId: 'ceo', text: 'Kenji is on it.' },
      { kind: 'bubble', agentId: 'ceo', text: 'Which color?', ask: true },
      { kind: 'bubble', agentId: 'ceo', text: 'Please check the build.', to: 'Kenji' },
    ]);
  });

  it('a task handed over reads as asking for it', () => {
    const w = world();
    w.tasks = { t1: { id: 't1', title: 'Write the launch post' } as Task };
    const r = reactionsFor(
      [
        say(
          'kenji',
          { from: 'colleague', name: 'Dana', content: '📋 **Write the launch post**' },
          { taskId: 't1' },
        ),
      ],
      w,
    );
    expect(r).toEqual([
      { kind: 'bubble', agentId: 'ceo', text: 'Could you take this: Write the launch post', to: 'Kenji' },
    ]);
  });

  it('stays quiet for the owner’s own words, problems, system notes and unknown speakers', () => {
    const w = world();
    const r = reactionsFor(
      [
        say('ceo', { from: 'owner', content: 'Hello' }),
        say('ceo', { from: 'agent', content: '⚠️ I couldn’t finish that. (timeout)' }),
        say('ceo', { from: 'agent', content: '⏹ Stopped.' }),
        say(
          'ceo',
          { from: 'agent', content: 'I was interrupted' },
          { data: { chat: { from: 'agent', content: 'x' }, retry: true } },
        ),
        say('kenji', { from: 'colleague', name: 'Offivelle Bots', content: '🔁 Switched brain' }),
        ev({ kind: 'tool.started', agentId: 'ceo' }),
      ],
      w,
    );
    expect(r).toEqual([]);
  });
});

describe('celebrations', () => {
  it('celebrates a task that is done, with its title and a short result', () => {
    const done = {
      id: 't1',
      title: 'Launch plan',
      assigneeId: 'kenji',
      status: 'done',
      result: 'Plan is in the vault. Next: review.',
    };
    const r = reactionsFor(
      [
        ev({ kind: 'task.state', agentId: 'kenji', data: { task: { ...done, status: 'running' } } }),
        ev({ kind: 'task.state', agentId: 'kenji', data: { task: done } }),
        ev({ kind: 'task.state', agentId: 'kenji', data: { task: { ...done, status: 'failed' } } }),
      ],
      world(),
    );
    expect(r).toEqual([
      { kind: 'done', agentId: 'kenji', taskId: 't1', title: 'Launch plan', result: 'Plan is in the vault.' },
    ]);
  });
});

describe('safety notices', () => {
  it('a new sign-in becomes a notice for the owner; other alerts stay in the feed', () => {
    const r = reactionsFor(
      [
        ev({
          kind: 'alert',
          agentId: 'system',
          text: 'New sign-in',
          data: { notice: 'device', device: { name: 'iPhone · Safari', via: 'tailscale' } },
        }),
        ev({ kind: 'alert', agentId: 'kenji', text: 'Blocked something' }),
      ],
      world(),
    );
    expect(r).toEqual([{ kind: 'notice', notice: 'device', name: 'iPhone · Safari', via: 'tailscale' }]);
  });

  it('an agent paused for asking too often becomes one notice, with who it is', () => {
    const r = reactionsFor(
      [
        ev({
          kind: 'alert',
          agentId: 'kenji',
          text: 'Kenji is paused',
          data: { notice: 'flood', agentId: 'kenji' },
        }),
      ],
      world(),
    );
    expect(r).toEqual([{ kind: 'notice', notice: 'flood', name: 'Kenji', agentId: 'kenji' }]);
  });
});

describe('only new events', () => {
  const feed = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({ seq: from + i }) as AgentEvent);

  it('treats the first look and a jump back in time as history', () => {
    expect(newEvents(feed(1, 10), 0)).toEqual({ fresh: [], last: 10 });
    expect(newEvents(feed(1, 5), 10)).toEqual({ fresh: [], last: 5 });
  });

  it('passes on what arrived since last time, but not a big jump', () => {
    expect(newEvents(feed(1, 12), 10).fresh.map((e) => e.seq)).toEqual([11, 12]);
    expect(newEvents(feed(1, 100), 10)).toEqual({ fresh: [], last: 100 });
    expect(newEvents(feed(1, 10), 10)).toEqual({ fresh: [], last: 10 });
  });
});
