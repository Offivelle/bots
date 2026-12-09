/**
 * The device-pixel ratio that keeps the office within its pixel budget for a canvas of this size
 * (in CSS pixels): never below `floor` (1: as sharp as the page itself; less only where there is
 * no graphics card), never above the screen's own ratio or the preset's ceiling, in steps of an
 * eighth so a small resize doesn't rebuild every buffer.
 */
export function budgetDpr(
  cssWidth: number,
  cssHeight: number,
  megapixels: number,
  ceiling: number,
  screenRatio: number,
  floor = 1,
): number {
  const area = Math.max(1, cssWidth * cssHeight);
  const fits = Math.sqrt((megapixels * 1_000_000) / area);
  const top = Math.max(floor, Math.min(ceiling, screenRatio));
  return Math.max(floor, Math.min(top, Math.floor(fits * 8) / 8));
}
