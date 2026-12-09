import type { AgentEvent } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { describeEvent, foldRepeats, isFeedWorthy, plainLine, toolName } from './format.ts';

const ev = (e: Partial<AgentEvent> & Pick<AgentEvent, 'kind'>): AgentEvent => ({
  v: 1,
  id: 'e',
  seq: 1,
  ts: 0,
  source: 'daemon',
  agentId: 'ceo',
  ...e,
});

describe('the activity list', () => {
  it('names tools the way people would say them', () => {
    expect(toolName('mcp__offivelle__assign_task')).toBe('Assign task');
    expect(toolName('mcp__offivelle__complete_task')).toBe('Complete task');
    expect(toolName('mcp__gmail__search')).toBe('Gmail: search');
    expect(toolName('mcp__claude-in-chrome__navigate')).toBe('Claude in chrome: navigate');
    expect(toolName('WebSearch')).toBe('WebSearch');
    expect(
      describeEvent(
        ev({
          kind: 'tool.started',
          tool: { name: 'mcp__offivelle__assign_task', summary: 'Leo: price check' },
        }),
      ).text,
    ).toBe('Assign task · Leo: price check');
  });

  it('shows messages as plain words', () => {
    expect(plainLine('**Kenji** is on it — see [the plan](https://x.io/p) and `notes.md`.')).toBe(
      'Kenji is on it — see the plan and notes.md.',
    );
    const said = ev({
      kind: 'message',
      text: 'Morning! **Leo** checks prices.',
      data: { chat: { from: 'agent' } },
    });
    expect(describeEvent(said).text).toBe('Morning! Leo checks prices.');
  });

  it('leaves usage and plan limits to the top bar', () => {
    expect(isFeedWorthy(ev({ kind: 'usage' }))).toBe(false);
    expect(isFeedWorthy(ev({ kind: 'quota' }))).toBe(false);
    expect(isFeedWorthy(ev({ kind: 'audit' }))).toBe(false);
    expect(isFeedWorthy(ev({ kind: 'message', text: 'hi' }))).toBe(true);
  });
});

describe('what the feed never shows', () => {
  it('has words for a changed agent, and never prints an event’s internal name', () => {
    expect(describeEvent(ev({ kind: 'agent.updated' })).text).toBe('settings changed');
    expect(describeEvent(ev({ kind: 'agent.updated', text: 'Nora got a new model' })).text).toBe(
      'Nora got a new model',
    );
    for (const kind of ['run.state', 'memory.proposed', 'context.compacted', 'budget'] as const) {
      expect(describeEvent(ev({ kind })).text).not.toContain('.');
    }
  });

  it('folds the same line in a row into one, counted, keeping the newest', () => {
    const lines = ['a', 'a', 'a', 'b', 'a', 'a'].map((text, i) => ({ text, i }));
    const folded = foldRepeats(lines, (l) => l.text);
    expect(folded.map((f) => [f.item.text, f.times, f.item.i])).toEqual([
      ['a', 3, 2],
      ['b', 1, 3],
      ['a', 2, 5],
    ]);
    expect(foldRepeats([], String)).toEqual([]);
  });
});
