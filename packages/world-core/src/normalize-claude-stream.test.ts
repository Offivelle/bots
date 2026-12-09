import { describe, expect, it } from 'vitest';
import { normalizeClaudeStream, type StreamContext } from './normalize-claude-stream.ts';

const ctx = (): StreamContext => ({ agentId: 'ceo', runId: 'r1', cwd: '/w', tools: new Map() });

describe('normalizeClaudeStream', () => {
  it('turns assistant text into a chat message from the agent', () => {
    const [ev] = normalizeClaudeStream(
      {
        type: 'assistant',
        session_id: 's',
        message: { content: [{ type: 'text', text: 'OK, I am online.' }] },
      },
      ctx(),
    );
    expect(ev).toMatchObject({
      kind: 'message',
      agentId: 'ceo',
      text: 'OK, I am online.',
      data: { chat: { from: 'agent', content: 'OK, I am online.' } },
    });
  });

  it('matches tool calls with their results', () => {
    const c = ctx();
    const [start] = normalizeClaudeStream(
      {
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 't1', name: 'WebSearch', input: { query: 'agent market 2026' } }],
        },
      },
      c,
    );
    expect(start).toMatchObject({
      kind: 'tool.started',
      activity: 'web',
      tool: { name: 'WebSearch', summary: 'agent market 2026' },
    });
    const [done] = normalizeClaudeStream(
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: false }] } },
      c,
    );
    expect(done).toMatchObject({
      kind: 'tool.finished',
      activity: 'web',
      outcome: 'ok',
      tool: { name: 'WebSearch' },
    });
  });

  it('reports cost and ends the turn on result', () => {
    const evs = normalizeClaudeStream(
      { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.0136, duration_ms: 1575 },
      ctx(),
    );
    expect(evs.map((e) => e.kind)).toEqual(['usage', 'turn.ended']);
    expect(evs[0]?.metrics).toMatchObject({ costUsd: 0.0136, durationMs: 1575 });
    expect(evs[1]?.outcome).toBe('ok');
  });

  it('marks failed runs', () => {
    const evs = normalizeClaudeStream({ type: 'result', subtype: 'error_max_turns', is_error: true }, ctx());
    expect(evs[1]).toMatchObject({ kind: 'turn.ended', outcome: 'error' });
  });

  it('reports the usage window', () => {
    const [ev] = normalizeClaudeStream(
      {
        type: 'rate_limit_event',
        rate_limit_info: { status: 'allowed', resetsAt: 1791264600, rateLimitType: 'five_hour' },
      },
      ctx(),
    );
    expect(ev).toMatchObject({ kind: 'quota', data: { status: 'allowed', window: 'five_hour' } });
  });

  it('reports paid extra usage: whether it is on, and in use now', () => {
    const [off] = normalizeClaudeStream(
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          rateLimitType: 'five_hour',
          overageStatus: 'rejected',
          isUsingOverage: false,
        },
      },
      ctx(),
    );
    expect(off?.data).toMatchObject({ overage: { status: 'rejected', using: false } });
    const [on] = normalizeClaudeStream(
      {
        type: 'rate_limit_event',
        rate_limit_info: { status: 'allowed', overageStatus: 'allowed', isUsingOverage: true },
      },
      ctx(),
    );
    expect(on?.data).toMatchObject({ overage: { status: 'allowed', using: true } });
  });

  it('keeps sub-agent text out of the owner chat', () => {
    const evs = normalizeClaudeStream(
      {
        type: 'assistant',
        parent_tool_use_id: 'p1',
        message: { content: [{ type: 'text', text: 'inner thoughts' }] },
      },
      ctx(),
    );
    expect(evs).toEqual([]);
  });
});
