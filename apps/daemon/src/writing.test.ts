import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Writing } from './runner.ts';

const delta = (text: string, extra: Record<string, unknown> = {}) => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
  ...extra,
});

describe('a reply while it is being written', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('passes on the text so far a few times a second, then clears when the message is whole', () => {
    const told: string[] = [];
    const writing = new Writing((text) => told.push(text), 100);
    writing.take({ event: { type: 'message_start' } });
    writing.take(delta('Good'));
    writing.take(delta(' morning'));
    expect(told).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(told).toEqual(['Good morning']);
    writing.take(delta(', Dana.'));
    vi.advanceTimersByTime(100);
    expect(told).toEqual(['Good morning', 'Good morning, Dana.']);
    writing.end();
    expect(told.at(-1)).toBe('');
    // Nothing more after the end, and a new message starts from nothing.
    vi.advanceTimersByTime(500);
    expect(told).toHaveLength(3);
    writing.take({ event: { type: 'message_start' } });
    writing.take(delta('Next'));
    vi.advanceTimersByTime(100);
    expect(told.at(-1)).toBe('Next');
  });

  it('leaves out what is not the agent’s own words to the owner', () => {
    const told: string[] = [];
    const writing = new Writing((text) => told.push(text), 100);
    // A helper inside the run, the input of a tool call, thinking.
    writing.take(delta('helper words', { parent_tool_use_id: 'toolu_1' }));
    writing.take({
      event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"a"' } },
    });
    writing.take({
      event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } },
    });
    vi.advanceTimersByTime(300);
    expect(told).toEqual([]);
    // Ending with nothing told tells nothing.
    writing.end();
    expect(told).toEqual([]);
  });

  it('sends only the newest part of a very long reply', () => {
    const told: string[] = [];
    const writing = new Writing((text) => told.push(text), 100);
    writing.take(delta('a'.repeat(7000)));
    writing.take(delta('the end'));
    vi.advanceTimersByTime(100);
    expect(told[0]).toHaveLength(6000);
    expect(told[0]?.endsWith('the end')).toBe(true);
  });
});
