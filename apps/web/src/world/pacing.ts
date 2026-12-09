/**
 * How long the office waits between two drawn pictures, as a decision that can be tested.
 *
 * Normally: the usual gap (about 60 a second in front, 30 behind another window). But when one
 * picture takes long to draw (a computer without a graphics card, a virtual machine), drawing as
 * often as possible would leave no time for the rest of the page: buttons and text would answer
 * late. So after a slow picture the office rests as long as that picture took: at most half of
 * the time goes to the office, the other half to everything else.
 */

/** A picture slower than this (ms) counts as slow: under ten a second. */
export const SLOW_PICTURE = 100;
/** However slow, the office is drawn at least this often (ms) while it is shown. */
export const LONGEST_GAP = 4000;
/** A browser driven by a test, drawing without a graphics card: nobody is looking, one picture a second. */
export const UNWATCHED_GAP = 1000;

export function gapAfter(usual: number, cost: number, unwatched = false): number {
  const floor = unwatched ? UNWATCHED_GAP : usual;
  if (!(cost > SLOW_PICTURE)) return floor;
  return Math.max(floor, Math.min(LONGEST_GAP, cost * 2));
}
