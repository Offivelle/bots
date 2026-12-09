import { describe, expect, it } from 'vitest';
import { advancePath, turnToward } from './characterMotion.ts';

describe('character movement', () => {
  it('turns consistently across frame rates and across the short side of 360°', () => {
    const run = (fps: number) => {
      let angle = 350;
      for (let i = 0; i < fps; i++) angle = turnToward(angle, 10, 1 / fps);
      return angle;
    };
    expect(run(30)).toBeCloseTo(run(120), 8);
    expect(run(60)).toBeGreaterThan(359);
    expect(run(60)).toBeLessThan(370);
  });

  it('carries movement through corners without losing a frame at each waypoint', () => {
    const path = [
      { x: 0, z: 1 },
      { x: 1, z: 1 },
      { x: 2, z: 1 },
    ];
    const result = advancePath({ x: 0, z: 0 }, path, 1.5);
    expect(result.pos).toEqual({ x: 0.5, z: 1 });
    expect(result.consumed).toBe(1);
    expect(result.traveled).toBe(1.5);
    expect(result.heading).toBe(90);
    expect(path).toHaveLength(3);
  });

  it('handles duplicate points and clamps movement at the destination', () => {
    const result = advancePath(
      { x: 0, z: 0 },
      [
        { x: 0, z: 0 },
        { x: 0, z: 1 },
      ],
      5,
    );
    expect(result.pos).toEqual({ x: 0, z: 1 });
    expect(result.consumed).toBe(2);
    expect(result.traveled).toBe(1);
  });
});
