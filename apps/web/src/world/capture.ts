import { addAfterEffect } from '@react-three/fiber';

/**
 * A copy of the office's last drawn frame, for the Share picture and the timelapse.
 *
 * The 3D canvas no longer keeps each frame after showing it (that cost memory and speed all day
 * for a feature used now and then). Its pixels can only be read in the same moment they are
 * drawn, so while someone asks for frames, each one is copied here right after it is drawn.
 */
let source: HTMLCanvasElement | null = null;
let copy: HTMLCanvasElement | null = null;
let wanted = 0;
const waiting = new Set<() => void>();

/** The scene tells us which canvas it draws into (and forgets it when it goes away). */
export function setOfficeCanvas(canvas: HTMLCanvasElement | null): void {
  source = canvas;
}

addAfterEffect(() => {
  if (wanted === 0 || !source || source.width === 0) return;
  copy ??= document.createElement('canvas');
  if (copy.width !== source.width || copy.height !== source.height) {
    copy.width = source.width;
    copy.height = source.height;
  }
  copy.getContext('2d')?.drawImage(source, 0, 0);
  for (const done of waiting) done();
  waiting.clear();
});

/** Start keeping copies of each frame; call the returned function when done. */
export function wantFrames(): () => void {
  wanted += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    wanted -= 1;
    if (wanted === 0) copy = null; // let the copy's memory go
  };
}

/** The newest copied frame (same size as the 3D canvas), or null before the first one. */
export function frameCopy(): HTMLCanvasElement | null {
  return copy;
}

/** Resolves once a frame drawn after this call has been copied (or after `ms`, if none is drawn). */
export function nextFrameCopy(ms = 1500): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(done);
      resolve(copy);
    }, ms);
    const done = () => {
      clearTimeout(timer);
      resolve(copy);
    };
    waiting.add(done);
  });
}
