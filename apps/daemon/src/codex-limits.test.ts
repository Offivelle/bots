import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexLimits, limitsIn, rolloutOf, windowName } from './codex-limits.ts';

const count = (limits: unknown) =>
  JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: limits } });
const free = {
  limit_id: 'codex',
  primary: { used_percent: 12.5, window_minutes: 43_200, resets_at: 1_796_073_732 },
  secondary: null,
  credits: { has_credits: false },
  plan_type: 'free',
  rate_limit_reached_type: null,
};

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mw-codex-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('the ChatGPT plan figures Codex records', () => {
  it('names a window by its length', () => {
    expect(windowName(300)).toBe('five_hour');
    expect(windowName(10_080)).toBe('seven_day');
    expect(windowName(43_200)).toBe('30_day');
    expect(windowName(120)).toBe('2_hour');
    expect(windowName(45)).toBe('45_minute');
  });

  it('reads the newest figures of a conversation record', () => {
    const text = [
      '{"type":"session_meta","payload":{"id":"x"}}',
      count({ ...free, primary: { ...free.primary, used_percent: 3 } }),
      '{"type":"response_item","payload":{"type":"message","content":"mentions \\"rate_limits\\" in passing"}}',
      count(free),
      '',
    ].join('\n');
    expect(limitsIn(text)).toEqual({
      windows: { '30_day': { utilization: 0.125, resetsAt: 1_796_073_732 } },
      plan: 'free',
    });
  });

  it('reads both windows of a paid plan, and says when a limit was hit', () => {
    const paid = {
      primary: { used_percent: 100, window_minutes: 300, resets_at: 10 },
      secondary: { used_percent: 140, window_minutes: 10_080 },
      plan_type: 'plus',
      rate_limit_reached_type: 'primary',
    };
    expect(limitsIn(count(paid))).toEqual({
      windows: { five_hour: { utilization: 1, resetsAt: 10 }, seven_day: { utilization: 1 } },
      plan: 'plus',
      reached: 'primary',
    });
  });

  it('is nothing when the record has no usable figures', () => {
    expect(limitsIn('')).toBeNull();
    expect(limitsIn('not json "rate_limits"')).toBeNull();
    expect(limitsIn(count(null))).toBeNull();
    expect(limitsIn(count({ primary: null, secondary: null, plan_type: 'free' }))).toBeNull();
    // A line cut in the middle (the start of a tail) is skipped, not fatal.
    expect(limitsIn(`${count(free).slice(40)}\n${count(free)}`)).toMatchObject({ plan: 'free' });
  });

  it('finds the record of one conversation among the newest days, and nothing for another', () => {
    const day = join(home, 'sessions', '2026', '11', '16');
    mkdirSync(day, { recursive: true });
    mkdirSync(join(home, 'sessions', '2026', '11', '15'), { recursive: true });
    writeFileSync(join(day, 'rollout-2026-11-16T03-00-00-019a-aaaa-bbbb.jsonl'), `${count(free)}\n`);
    writeFileSync(
      join(home, 'sessions', '2026', '11', '15', 'rollout-2026-11-15T10-00-00-019a-cccc-dddd.jsonl'),
      `${count({ ...free, plan_type: 'plus' })}\n`,
    );
    expect(rolloutOf(home, '019a-aaaa-bbbb')).toContain('rollout-2026-11-16T03-00-00-019a-aaaa-bbbb.jsonl');
    expect(codexLimits(home, '019a-aaaa-bbbb')?.plan).toBe('free');
    expect(codexLimits(home, '019a-cccc-dddd')?.plan).toBe('plus');
    expect(codexLimits(home, '019a-nope-nope')).toBeNull();
    // A name that could walk out of the folder is never looked up.
    expect(rolloutOf(home, '../../auth')).toBeNull();
    expect(codexLimits(join(home, 'missing'), '019a-aaaa-bbbb')).toBeNull();
  });
});
