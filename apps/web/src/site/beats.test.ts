import type { AgentEvent } from '@offivelle/protocol';
import { describe, expect, it } from 'vitest';
import sample from '../demo/day.json';
import { type Day, gapAfter, jumpFor, planBeats } from './beats.ts';

const day = sample as Day;
const beats = planBeats(day);
const everyone = () => true;
const onPhones = (id: string) => ['ceo', 'leo', 'sam'].includes(id);

describe('the sample day, directed by the scroll', () => {
  it('finds each moment of the day', () => {
    const at = (i: number) => day.events[i] as AgentEvent;
    expect(at(beats.morning).kind).toBe('message');
    expect(at(beats.morning).agentId).toBe('ceo');
    expect(at(beats.team).kind).toBe('task.state');
    expect(beats.team).toBeGreaterThan(beats.morning);
    expect(beats.requests.length).toBeGreaterThanOrEqual(2);
    for (const r of beats.requests) expect(at(r.at + 1).kind).toBe('approval.created');
    expect(at(beats.evening).agentId).toBe('ceo');
    expect(beats.evening).toBeGreaterThan(beats.requests.at(-1)?.at ?? 0);
  });

  it('jumps to the CEO handing out work in scene 2, unless it is already happening', () => {
    expect(jumpFor(2, beats.evening, beats, false, everyone)).toBe(beats.morning);
    expect(jumpFor(2, beats.morning + 3, beats, false, everyone)).toBeNull();
  });

  it('keeps the team working in scenes 3 and 4', () => {
    expect(jumpFor(3, beats.morning, beats, false, everyone)).toBe(beats.team);
    expect(jumpFor(4, beats.team + 5, beats, false, everyone)).toBeNull();
  });

  it('brings a request in scene 5, and a new one to the phone in scene 7', () => {
    const [first, second] = beats.requests;
    expect(jumpFor(5, beats.team, beats, false, everyone)).toBe(first?.at);
    // A request already waits: nothing changes.
    expect(jumpFor(5, (first?.at ?? 0) + 2, beats, true, everyone)).toBeNull();
    // After the visitor approved the first one, the phone gets the next.
    expect(jumpFor(7, (first?.at ?? 0) + 3, beats, false, everyone)).toBe(second?.at);
    // Past the last request: the first again.
    expect(jumpFor(5, beats.evening, beats, false, everyone)).toBe(first?.at);
  });

  it('only asks through people the page shows', () => {
    const shown = beats.requests.filter((r) => onPhones(r.agentId)).map((r) => r.at);
    for (const scene of [5, 7]) {
      for (let cursor = beats.morning; cursor < day.events.length; cursor += 7) {
        const to = jumpFor(scene, cursor, beats, false, onPhones);
        if (to !== null) expect(shown).toContain(to);
      }
    }
  });

  it('ends the day with the CEO’s wrap-up in scene 8', () => {
    expect(jumpFor(8, beats.team, beats, false, everyone)).toBe(beats.evening);
    expect(jumpFor(8, beats.evening + 1, beats, false, everyone)).toBeNull();
  });

  it('leaves time to read what people say', () => {
    const said = day.events.find(
      (e) => e.kind === 'message' && (e.data?.chat as { from?: string })?.from === 'agent',
    );
    const next = said && day.events[day.events.indexOf(said) + 1];
    expect(said && next && gapAfter(said, next)).toBeGreaterThanOrEqual(3000);
    const tool = day.events.find((e) => e.kind === 'tool.started') as AgentEvent;
    const after = day.events[day.events.indexOf(tool) + 1] as AgentEvent;
    expect(gapAfter(tool, after)).toBeLessThanOrEqual(4000);
  });
});
