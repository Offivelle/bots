import { describe, expect, it } from 'vitest';
import { lastAssistantText } from './remote.ts';

const line = (o: unknown) => JSON.stringify(o);

describe('lastAssistantText', () => {
  it('returns the reply to the latest owner prompt, skipping tool results', () => {
    const jsonl = [
      line({ type: 'user', message: { content: 'first' } }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'first answer' }] } }),
      line({ type: 'user', message: { content: [{ type: 'text', text: 'second' }] } }),
      line({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't', name: 'WebSearch', input: {} }] },
      }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' }] } }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Found it.' }] } }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Details…' }] } }),
      '{"type":"assist', // partial line being written
    ].join('\n');
    expect(lastAssistantText(jsonl)).toBe('Found it.\n\nDetails…');
  });

  it('returns null when there is no reply yet', () => {
    expect(lastAssistantText(line({ type: 'user', message: { content: 'hi' } }))).toBeNull();
  });
});
