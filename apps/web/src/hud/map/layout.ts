/**
 * Where to draw things so that what is linked sits together: a small force layout (things push
 * each other apart, links pull their two ends together), made for a few hundred things at most.
 * The same input always gives the same picture, so the map doesn't jump around between looks.
 */

export interface Placed {
  id: string;
  /** 0…1 across and down the drawing area. */
  x: number;
  y: number;
}

export function layout(
  ids: readonly string[],
  links: ReadonlyArray<{ from: string; to: string; weight?: number }>,
  rounds = 220,
): Placed[] {
  const n = ids.length;
  if (n === 0) return [];
  if (n === 1) return [{ id: ids[0] as string, x: 0.5, y: 0.5 }];
  const at = new Map(ids.map((id, i) => [id, i]));
  // Start on a spiral: evenly spread, and the same every time.
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = 0.45 * Math.sqrt((i + 0.5) / n);
    const a = i * 2.399963229728653; // the golden angle
    x[i] = r * Math.cos(a);
    y[i] = r * Math.sin(a);
  }
  const pairs = links
    .map((l) => [at.get(l.from), at.get(l.to), l.weight ?? 1] as const)
    .filter(
      (p): p is readonly [number, number, number] =>
        p[0] !== undefined && p[1] !== undefined && p[0] !== p[1],
    );
  const k = Math.sqrt(1 / n); // the distance things like to keep
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let round = 0; round < rounds; round += 1) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let ux = (x[i] as number) - (x[j] as number);
        let uy = (y[i] as number) - (y[j] as number);
        let d2 = ux * ux + uy * uy;
        if (d2 < 1e-9) {
          // On top of each other: nudge apart along a direction that depends only on who they are.
          ux = Math.cos(i * 1.7 + j) * 1e-3;
          uy = Math.sin(i * 1.7 + j) * 1e-3;
          d2 = 1e-6;
        }
        const push = (k * k) / d2;
        dx[i] = (dx[i] as number) + ux * push;
        dy[i] = (dy[i] as number) + uy * push;
        dx[j] = (dx[j] as number) - ux * push;
        dy[j] = (dy[j] as number) - uy * push;
      }
    }
    for (const [a, b, w] of pairs) {
      const ux = (x[a] as number) - (x[b] as number);
      const uy = (y[a] as number) - (y[b] as number);
      const d = Math.sqrt(ux * ux + uy * uy) || 1e-6;
      const pull = ((d * d) / k) * Math.min(3, Math.sqrt(w));
      dx[a] = (dx[a] as number) - (ux / d) * pull;
      dy[a] = (dy[a] as number) - (uy / d) * pull;
      dx[b] = (dx[b] as number) + (ux / d) * pull;
      dy[b] = (dy[b] as number) + (uy / d) * pull;
    }
    // Smaller steps as it settles; a light pull to the middle keeps loose things in the picture.
    const heat = 0.12 * (1 - round / rounds) + 0.004;
    for (let i = 0; i < n; i += 1) {
      const fx = (dx[i] as number) - (x[i] as number) * 0.6;
      const fy = (dy[i] as number) - (y[i] as number) * 0.6;
      const f = Math.sqrt(fx * fx + fy * fy) || 1e-6;
      const step = Math.min(f, heat);
      x[i] = (x[i] as number) + (fx / f) * step;
      y[i] = (y[i] as number) + (fy / f) * step;
    }
  }
  // Fit the picture into the area, with a margin.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i += 1) {
    minX = Math.min(minX, x[i] as number);
    maxX = Math.max(maxX, x[i] as number);
    minY = Math.min(minY, y[i] as number);
    maxY = Math.max(maxY, y[i] as number);
  }
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  return ids.map((id, i) => ({
    id,
    x: 0.08 + (((x[i] as number) - minX) / w) * 0.84,
    y: 0.1 + (((y[i] as number) - minY) / h) * 0.8,
  }));
}

/**
 * Move drawn circles apart until none lie on top of each other (as far as there is room), and
 * keep them inside the drawing. `x`, `y` and `r` are in the drawing's own units.
 */
export function separate<T extends { x: number; y: number; r: number }>(
  items: readonly T[],
  width: number,
  height: number,
  gap = 8,
  rounds = 60,
): T[] {
  const out = items.map((i) => ({ ...i }));
  for (let round = 0; round < rounds; round += 1) {
    let moved = false;
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        const a = out[i] as T;
        const b = out[j] as T;
        let ux = b.x - a.x;
        let uy = b.y - a.y;
        let d = Math.hypot(ux, uy);
        const need = a.r + b.r + gap;
        if (d >= need) continue;
        if (d < 1e-6) {
          ux = Math.cos(i + j * 1.3);
          uy = Math.sin(i + j * 1.3);
          d = 1;
        }
        const push = (need - d) / 2;
        a.x -= (ux / d) * push;
        a.y -= (uy / d) * push;
        b.x += (ux / d) * push;
        b.y += (uy / d) * push;
        moved = true;
      }
    }
    for (const p of out) {
      p.x = Math.min(width - p.r - 4, Math.max(p.r + 4, p.x));
      p.y = Math.min(height - p.r - 4, Math.max(p.r + 4, p.y));
    }
    if (!moved) break;
  }
  return out;
}
