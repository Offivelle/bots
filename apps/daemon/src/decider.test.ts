import { describe, expect, it } from 'vitest';
import { parseDecision } from './decider.ts';

describe('System 1 answers', () => {
  const opts = ['safe', 'risky'] as const;
  it('reads a clean JSON verdict', () => {
    expect(parseDecision('{"choice":"risky","confidence":0.9,"reason":"deletes src"}', opts)).toEqual({
      choice: 'risky',
      confidence: 0.9,
      reason: 'deletes src',
    });
  });
  it('copes with fences, flag-style keys and percentages', () => {
    expect(
      parseDecision('```json\n{ "risky": true, "confidence": 85, "reason": "x" }\n```', opts),
    ).toMatchObject({
      choice: 'risky',
      confidence: 0.85,
    });
  });
  it('falls back to the first option word in prose, with a middling confidence', () => {
    expect(parseDecision('I think this is safe to run.', opts)).toMatchObject({
      choice: 'safe',
      confidence: 0.6,
    });
    expect(parseDecision('no idea', opts)).toBeNull();
  });
});
