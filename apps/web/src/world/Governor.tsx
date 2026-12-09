import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { setQuality, worldStore } from '../state/worldStore.ts';
import { decide, freshGovernor } from './governor.ts';

/** After the office opens, or after a change of level, this long is not measured (things are still loading). */
const SETTLE_S = 5;
const WINDOW_S = 2;
/** A gap this long (s) between two pictures… */
const LONG_GAP_S = 0.25;
/** …this many times in a row, while the owner is looking, is a slow office, not a pause. */
const LONG_GAPS = 3;

/**
 * Automatic quality in the office: measures how smoothly it draws while the owner is looking at it
 * (in front, not hidden, not paused), and lets `decide` pick the level.
 */
export function Governor() {
  const s = useRef({ state: freshGovernor(), frames: 0, time: 0, settle: SETTLE_S, longGaps: 0 });
  useFrame((_, delta) => {
    // A browser driven by a test or a robot draws without a graphics card, and nobody is looking.
    if (navigator.webdriver) return;
    const g = s.current;
    // Behind another window the office is drawn at half pace on purpose: that is not "slow".
    if (document.hidden || !document.hasFocus()) {
      g.frames = 0;
      g.time = 0;
      g.longGaps = 0;
      return;
    }
    const measured = (fps: number) => {
      g.frames = 0;
      g.time = 0;
      const { state, next } = decide(g.state, fps, worldStore.getState().quality);
      g.state = state;
      if (next) {
        g.settle = SETTLE_S;
        setQuality(next);
      }
    };
    if (delta > LONG_GAP_S) {
      // One long gap is a pause (the computer slept, a dialog held the page). Several in a row,
      // with the owner looking, is an office that draws under four pictures a second: each run
      // of them counts as one slow measurement, so it goes lighter instead of staying stuck.
      g.frames = 0;
      g.time = 0;
      g.longGaps += 1;
      if (g.settle > 0) g.settle -= Math.min(delta, 1);
      else if (g.longGaps >= LONG_GAPS) {
        g.longGaps = 0;
        measured(1 / delta);
      }
      return;
    }
    g.longGaps = 0;
    if (g.settle > 0) {
      g.settle -= delta;
      return;
    }
    g.frames += 1;
    g.time += delta;
    if (g.time < WINDOW_S) return;
    measured(g.frames / g.time);
  });
  return null;
}
