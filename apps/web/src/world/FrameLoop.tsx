import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { softwareDrawing } from '../ui/webgl.ts';
import { gapAfter } from './pacing.ts';

/** Between two drawn frames, at least this long (ms): about 60 a second, also on 120 Hz screens. */
const FRONT_GAP = 13;
/** Behind another window the office keeps living, at about half the pace. */
const BACK_GAP = 31;

/**
 * When the office is drawn. The canvas itself never draws on its own (`frameloop="never"`):
 *   - not at all while the page is hidden (minimized, another tab, the window closed to the menu bar);
 *   - about 30 times a second while another window has the keyboard;
 *   - about 60 times a second in front, never more, even on a 120 Hz screen;
 *   - less often where one picture takes long to draw (no graphics card): after a slow picture it
 *     rests as long as that picture took, so buttons and text keep answering (see pacing.ts).
 */
let drawn = 0;
/** How many frames the office has drawn since the page opened (the performance check reads it). */
export function framesDrawn(): number {
  return drawn;
}

export function FrameLoop() {
  const advance = useThree((s) => s.advance);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    /** How long the last picture took: from its start until the page got its next turn. */
    let cost = 0;
    let measured = true;
    // A browser driven by a test, drawing without a graphics card: nobody is looking.
    const unwatched = navigator.webdriver && softwareDrawing();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden) {
        measured = true; // the wait that follows is not this picture's cost
        return;
      }
      if (!measured) {
        cost = now - last;
        measured = true;
      }
      if (now - last < gapAfter(document.hasFocus() ? FRONT_GAP : BACK_GAP, cost, unwatched)) return;
      last = now;
      measured = false;
      drawn += 1;
      advance(now / 1000);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [advance]);
  return null;
}
