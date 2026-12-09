import { describe, expect, it } from 'vitest';
import { blendAt, cameraAt, distanceFor, hourAt, SCENES, sceneAt } from './scenes.ts';

const dist = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));

describe('the website scenes', () => {
  it('has the eight scenes of the plan', () => {
    expect(SCENES.map((s) => s.id)).toEqual([
      'arrival',
      'ceo',
      'team',
      'work',
      'approve',
      'mac',
      'phone',
      'join',
    ]);
  });

  it('rests at each scene and glides between them', () => {
    expect(blendAt(0)).toBe(0);
    expect(blendAt(0.05)).toBe(0);
    expect(blendAt(0.5)).toBeCloseTo(0.5);
    expect(blendAt(1)).toBe(1);
    for (let f = 0; f < 1; f += 0.05) expect(blendAt(f + 0.05)).toBeGreaterThanOrEqual(blendAt(f));
  });

  it('picks the nearest scene', () => {
    expect(sceneAt(-1)).toBe(0);
    expect(sceneAt(0.4)).toBe(0);
    expect(sceneAt(0.6)).toBe(1);
    expect(sceneAt(99)).toBe(7);
  });

  it('looks at each scene’s target when it fills the screen', () => {
    for (const layout of ['wide', 'tall'] as const) {
      SCENES.forEach((scene, i) => {
        const cam = cameraAt(i, layout, layout === 'wide' ? 1.6 : 0.46);
        const shot = scene[layout];
        expect(dist(cam.target, shot.target)).toBeLessThan(1e-6);
        // Above the walls: the office is seen as a cutaway model (Shell.tsx cuts it above 4 m).
        expect(cam.position[1]).toBeGreaterThan(4);
      });
    }
  });

  it('moves the camera smoothly while the visitor scrolls (no jumps)', () => {
    for (const layout of ['wide', 'tall'] as const) {
      let prev = cameraAt(0, layout, 1.6);
      for (let p = 0.01; p <= 7; p += 0.01) {
        const cam = cameraAt(p, layout, 1.6);
        expect(dist(cam.position, prev.position)).toBeLessThan(3);
        // Never down among the walls, also between scenes.
        expect(cam.position[1]).toBeGreaterThan(4);
        prev = cam;
      }
    }
  });

  it('shows the same metres across on any screen shape', () => {
    // A taller screen needs the camera further back for the same width.
    expect(distanceFor(30, 0.5, 40)).toBeGreaterThan(distanceFor(30, 1.6, 40));
    expect(distanceFor(60, 1.6, 40)).toBeCloseTo(2 * distanceFor(30, 1.6, 40));
  });

  it('runs the day forward: morning to sunset in light mode, evening to night in dark', () => {
    for (const scheme of ['light', 'dark'] as const) {
      let prev = hourAt(0, scheme);
      for (let p = 0.1; p <= 7; p += 0.1) {
        const hour = hourAt(p, scheme);
        expect(hour).toBeGreaterThanOrEqual(prev);
        prev = hour;
      }
    }
    expect(hourAt(0, 'light')).toBeLessThan(10);
    expect(hourAt(7, 'light')).toBeGreaterThan(19);
    expect(hourAt(0, 'dark')).toBeGreaterThan(17);
    expect(hourAt(7, 'dark')).toBeGreaterThan(21);
  });
});
