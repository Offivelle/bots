import type { Quality } from './quality.ts';

/**
 * Automatic quality, as a decision that can be tested: given how smoothly the office drew in the
 * last two seconds, should it draw lighter, richer, or as it is?
 *
 * - Too slow (under 42 pictures a second) twice in a row: one step lighter.
 * - Smooth (over 57) for half a minute, after it had to go lighter: try one step richer again,
 *   once. If that stutters, it goes back and stays there for this session.
 * - Never above "High" by itself, never more than three changes in a session: every change
 *   rebuilds what is drawn, and an office that keeps changing its look is worse than a steady one.
 */

const ORDER: Quality[] = ['low', 'medium', 'high', 'ultra'];
/** The richest level it picks by itself. */
export const CEILING: Quality = 'high';
export const SLOW_FPS = 42;
export const SMOOTH_FPS = 57;
/** Windows of about two seconds each. */
const SLOW_WINDOWS = 2;
const SMOOTH_WINDOWS = 15;
const MAX_CHANGES = 3;

export interface GovernorState {
  slow: number;
  smooth: number;
  changes: number;
  /** It went lighter at least once (only then is richer worth a try). */
  wentDown: boolean;
  /** The one try to go richer again was used. */
  triedUp: boolean;
}

export const freshGovernor = (): GovernorState => ({
  slow: 0,
  smooth: 0,
  changes: 0,
  wentDown: false,
  triedUp: false,
});

/** One measured window: the new state and the level to switch to (or none). */
export function decide(
  s: GovernorState,
  fps: number,
  quality: Quality,
): { state: GovernorState; next?: Quality } {
  const at = ORDER.indexOf(quality);
  const state: GovernorState = {
    ...s,
    slow: fps < SLOW_FPS ? s.slow + 1 : 0,
    smooth: fps > SMOOTH_FPS ? s.smooth + 1 : 0,
  };
  if (state.changes >= MAX_CHANGES) return { state };
  if (state.slow >= SLOW_WINDOWS && at > 0) {
    return {
      state: { ...state, slow: 0, smooth: 0, changes: state.changes + 1, wentDown: true },
      next: ORDER[at - 1] as Quality,
    };
  }
  if (state.smooth >= SMOOTH_WINDOWS && state.wentDown && !state.triedUp && at < ORDER.indexOf(CEILING)) {
    return {
      state: { ...state, slow: 0, smooth: 0, changes: state.changes + 1, triedUp: true },
      next: ORDER[at + 1] as Quality,
    };
  }
  return { state };
}
