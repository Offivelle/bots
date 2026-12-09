import { describe, expect, it } from 'vitest';
import { budgetDpr } from './pixelBudget.ts';

describe('how sharply the office is drawn', () => {
  it('draws a full 4K window within the budget instead of four times as heavy', () => {
    // 1920×1080 CSS pixels on a 2× screen: full sharpness would be 8.3 million pixels.
    const dpr = budgetDpr(1920, 1080, 4, 2, 2);
    expect(dpr).toBe(1.375);
    expect((1920 * dpr * 1080 * dpr) / 1e6).toBeLessThanOrEqual(4);
  });

  it('keeps full sharpness when the window is small enough', () => {
    expect(budgetDpr(1200, 800, 4, 2, 2)).toBe(2);
    expect(budgetDpr(1440, 900, 8.3, 2, 2)).toBe(2);
  });

  it('never goes above the screen’s own ratio or the setting’s ceiling', () => {
    expect(budgetDpr(800, 600, 8.3, 2, 1)).toBe(1);
    expect(budgetDpr(800, 600, 8.3, 1.5, 3)).toBe(1.5);
  });

  it('never draws coarser than the page itself, however big the window', () => {
    expect(budgetDpr(3840, 2160, 2.1, 2, 1)).toBe(1);
    expect(budgetDpr(0, 0, 4, 2, 2)).toBe(2);
  });

  it('without a graphics card, draws coarser than the page so the office can move at all', () => {
    // 1440×900 within 0.35 million pixels: half the page's sharpness, 720×450.
    expect(budgetDpr(1440, 900, 0.35, 1, 1, 0.5)).toBe(0.5);
    // A small window needs less softening; never below the floor, however big the window.
    expect(budgetDpr(800, 500, 0.35, 1, 2, 0.5)).toBe(0.875);
    expect(budgetDpr(3840, 2160, 0.35, 1, 1, 0.5)).toBe(0.5);
  });

  it('moves in steps of an eighth, so a small resize does not rebuild every buffer', () => {
    for (const width of [1500, 1600, 1700, 1800, 1900]) {
      expect((budgetDpr(width, 1000, 4, 2, 2) * 8) % 1).toBe(0);
    }
  });
});
