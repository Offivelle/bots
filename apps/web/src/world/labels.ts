import type { P2 } from './floorplan.ts';

/**
 * One DOM layer for every in-world label (rooms, zones, agents). The 3D scene projects each
 * anchor to screen space once per frame and writes the element's transform directly —
 * no React re-render, no per-label React root.
 */
export interface LabelAnchor {
  /** World position source; read every frame so moving agents are tracked. */
  at: () => (P2 & { y: number }) | null;
  el: HTMLElement | null;
  /** Its size on screen (px), measured now and then when labels are kept inside the edges. */
  w?: number;
  h?: number;
}

export const labelAnchors = new Map<string, LabelAnchor>();

export function registerLabel(id: string, at: LabelAnchor['at']): (el: HTMLElement | null) => void {
  return (el) => {
    if (el) labelAnchors.set(id, { at, el });
    else labelAnchors.delete(id);
  };
}
