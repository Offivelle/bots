import { describe, expect, it } from 'vitest';
import { gapAfter, LONGEST_GAP, UNWATCHED_GAP } from './pacing.ts';

describe('how often the office is drawn', () => {
  it('keeps the usual pace while pictures are quick', () => {
    expect(gapAfter(13, 8)).toBe(13);
    expect(gapAfter(31, 16)).toBe(31);
    // 25 a second is slow to look at, but the page still answers: no rest needed.
    expect(gapAfter(13, 40)).toBe(13);
    expect(gapAfter(13, 100)).toBe(13);
  });

  it('after a slow picture, rests as long as it took, so the page keeps answering', () => {
    // 400 ms to draw: the next one starts 800 ms after this one started.
    expect(gapAfter(13, 400)).toBe(800);
    expect(gapAfter(31, 150)).toBe(300);
  });

  it('still draws now and then, however slow the computer', () => {
    expect(gapAfter(13, 30_000)).toBe(LONGEST_GAP);
  });

  it('a measurement that makes no sense changes nothing', () => {
    expect(gapAfter(13, Number.NaN)).toBe(13);
    expect(gapAfter(13, -5)).toBe(13);
  });

  it('with nobody looking and no graphics card, one picture a second is enough', () => {
    expect(gapAfter(13, 8, true)).toBe(UNWATCHED_GAP);
    expect(gapAfter(13, 400, true)).toBe(UNWATCHED_GAP);
    expect(gapAfter(13, 900, true)).toBe(1800);
  });
});
