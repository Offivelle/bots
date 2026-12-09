import type { AgentEvent } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import { activityLines } from './activity.ts';

let seq = 0;
const audit = (
  method: string,
  route: string,
  status: number,
  actor: { name: string; role: string },
): AgentEvent => {
  seq += 1;
  return {
    v: 1,
    id: `a${seq}`,
    seq,
    ts: seq * 1000,
    source: 'user',
    kind: 'audit',
    agentId: 'system',
    data: { actor: { id: 'x', ...actor }, method, route, status, params: {} },
  };
};
const owner = { name: 'Dana', role: 'owner' };
const mia = { name: 'Mia', role: 'manager' };

describe('what people changed, in plain words', () => {
  it('says who did what, newest first, and whether it worked', () => {
    const lines = activityLines([
      audit('POST', '/v1/agents', 201, owner),
      audit('POST', '/v1/agents/:id/stop', 200, mia),
      audit('POST', '/v1/members', 403, mia),
    ]);
    expect(lines.map((l) => [l.who, l.what, l.failed])).toEqual([
      ['Mia', 'invited a person', true],
      ['Mia', 'stopped an agent', false],
      ['You', 'hired someone', false],
    ]);
  });

  it('marks everyday things, keeps an unknown action readable, and ignores other events', () => {
    const lines = activityLines([
      audit('POST', '/v1/agents/:id/chat', 202, owner),
      audit('POST', '/v1/something/new', 200, owner),
      { ...audit('POST', '/v1/agents', 201, owner), kind: 'message' },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.everyday)?.what).toBe('sent a message to an agent');
    expect(lines.find((l) => !l.everyday)?.what).toBe('changed something (POST /v1/something/new)');
  });
});
