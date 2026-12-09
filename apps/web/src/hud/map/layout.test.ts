import { describe, expect, it } from 'vitest';
import { layout, separate } from './layout.ts';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('placing things on the map', () => {
  it('keeps everything inside the picture, and is the same every time', () => {
    const ids = Array.from({ length: 60 }, (_, i) => `n${i}`);
    const links = ids.slice(1).map((id, i) => ({ from: id, to: `n${Math.floor(i / 3)}` }));
    const placed = layout(ids, links);
    expect(placed.map((p) => p.id)).toEqual(ids);
    for (const p of placed) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(0.07);
      expect(p.x).toBeLessThanOrEqual(0.93);
      expect(p.y).toBeGreaterThanOrEqual(0.09);
      expect(p.y).toBeLessThanOrEqual(0.91);
    }
    expect(layout(ids, links)).toEqual(placed);
  });

  it('puts linked things nearer to each other than unlinked ones', () => {
    // Two tight groups of five, with nothing between them.
    const a = ['a1', 'a2', 'a3', 'a4', 'a5'];
    const b = ['b1', 'b2', 'b3', 'b4', 'b5'];
    const within = (g: string[]) => g.flatMap((x, i) => g.slice(i + 1).map((y) => ({ from: x, to: y })));
    const placed = new Map(layout([...a, ...b], [...within(a), ...within(b)]).map((p) => [p.id, p]));
    const get = (id: string) => placed.get(id) as { x: number; y: number };
    const inside = dist(get('a1'), get('a2'));
    const across = Math.min(...a.flatMap((x) => b.map((y) => dist(get(x), get(y)))));
    expect(across).toBeGreaterThan(inside * 1.5);
  });

  it('never puts two things on the same spot, and copes with one or none', () => {
    const placed = layout(['a', 'b', 'c', 'd'], []);
    for (let i = 0; i < placed.length; i += 1)
      for (let j = i + 1; j < placed.length; j += 1)
        expect(
          dist(placed[i] as { x: number; y: number }, placed[j] as { x: number; y: number }),
        ).toBeGreaterThan(0.05);
    expect(layout([], [])).toEqual([]);
    expect(layout(['only'], [])).toEqual([{ id: 'only', x: 0.5, y: 0.5 }]);
    // Links to things that are not there are ignored.
    expect(layout(['a', 'b'], [{ from: 'a', to: 'ghost' }])).toHaveLength(2);
  });

  it('moves circles apart so none lies on another, and keeps them in the picture', () => {
    const circles = [
      { id: 'a', x: 500, y: 300, r: 70 },
      { id: 'b', x: 510, y: 305, r: 60 },
      { id: 'c', x: 500, y: 300, r: 40 },
      { id: 'd', x: 990, y: 590, r: 50 },
    ];
    const apart = separate(circles, 1000, 600);
    for (let i = 0; i < apart.length; i += 1) {
      const p = apart[i] as (typeof circles)[number];
      expect(p.x - p.r).toBeGreaterThanOrEqual(0);
      expect(p.x + p.r).toBeLessThanOrEqual(1000);
      expect(p.y - p.r).toBeGreaterThanOrEqual(0);
      expect(p.y + p.r).toBeLessThanOrEqual(600);
      for (let j = i + 1; j < apart.length; j += 1) {
        const q = apart[j] as (typeof circles)[number];
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(p.r + q.r);
      }
    }
    // The input is left as it was, and what already fits is not moved.
    expect(circles[0]).toEqual({ id: 'a', x: 500, y: 300, r: 70 });
    expect(
      separate(
        [
          { x: 100, y: 100, r: 20 },
          { x: 400, y: 400, r: 20 },
        ],
        1000,
        600,
      ),
    ).toEqual([
      { x: 100, y: 100, r: 20 },
      { x: 400, y: 400, r: 20 },
    ]);
  });
});
