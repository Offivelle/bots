import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { Vector3 } from 'three';
import { labelAnchors } from './labels.ts';

/** Room (px) to keep between labels and the canvas's edges, e.g. below a page's own top bar. */
export interface LabelInset {
  top: number;
  side: number;
}

/**
 * Projects every registered label anchor to screen space each frame (see labels.ts). With an
 * `inset` (the website), labels stay whole on screen: one at an edge slides inside it, and the
 * labels of people out of view are hidden. The app keeps labels exactly over their people.
 */
export function LabelProjector({ inset }: { inset?: LabelInset }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const v = useMemo(() => new Vector3(), []);
  const frame = useRef(0);

  useFrame(() => {
    // Sizes are read every few frames, all at once before any label moves (one layout, not many).
    if (inset && frame.current++ % 8 === 0) {
      for (const anchor of labelAnchors.values()) {
        if (!anchor.el) continue;
        anchor.w = anchor.el.offsetWidth;
        anchor.h = anchor.el.offsetHeight;
      }
    }
    const reach = inset ? 1 : 1.2;
    for (const anchor of labelAnchors.values()) {
      const el = anchor.el;
      const p = anchor.at();
      if (!el) continue;
      if (!p) {
        el.style.visibility = 'hidden';
        continue;
      }
      v.set(p.x, p.y, p.z).project(camera);
      const visible = v.z < 1 && v.x > -reach && v.x < reach && v.y > -reach && v.y < reach;
      el.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      let x = ((v.x + 1) / 2) * size.width;
      let y = ((1 - v.y) / 2) * size.height;
      if (inset && anchor.w) {
        const half = anchor.w / 2;
        x = Math.min(Math.max(x, inset.side + half), size.width - inset.side - half);
        y = Math.max(y, inset.top + (anchor.h ?? 0));
      }
      el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      // Nearer labels sit on top.
      el.style.zIndex = String(Math.round((1 - v.z) * 1e5));
    }
  });
  return null;
}
