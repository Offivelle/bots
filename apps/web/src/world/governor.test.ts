import { describe, expect, it } from 'vitest';
import { decide, freshGovernor, type GovernorState } from './governor.ts';
import type { Quality } from './quality.ts';

/** Feed it a run of measured windows; returns every change of level it made. */
function run(start: Quality, fps: number[], from: GovernorState = freshGovernor()) {
  let state = from;
  let quality = start;
  const changes: Quality[] = [];
  for (const f of fps) {
    const d = decide(state, f, quality);
    state = d.state;
    if (d.next) {
      quality = d.next;
      changes.push(quality);
    }
  }
  return { changes, quality, state };
}
const times = (n: number, fps: number) => Array.from({ length: n }, () => fps);

describe('automatic quality', () => {
  it('leaves a smooth office alone, and one slow moment too', () => {
    expect(run('high', times(40, 60)).changes).toEqual([]);
    expect(run('high', [60, 30, 60, 60, 35, 60]).changes).toEqual([]);
  });

  it('goes one step lighter when it stutters twice in a row, and further only if it still does', () => {
    expect(run('high', [60, 30, 28]).changes).toEqual(['medium']);
    expect(run('high', [30, 28, 60, 60, 60]).quality).toBe('medium');
    expect(run('high', [30, 28, 25, 20]).changes).toEqual(['medium', 'low']);
    expect(run('low', times(10, 10)).changes).toEqual([]); // nothing lighter than Low
  });

  it('tries richer once after half a minute of smooth drawing, and goes back for good if that stutters', () => {
    const down = run('high', [30, 28]);
    const up = run('medium', times(15, 60), down.state);
    expect(up.changes).toEqual(['high']);
    const again = run('high', [30, 28, ...times(40, 60)], up.state);
    expect(again.changes).toEqual(['medium']); // back down, and no second try
    expect(again.state.changes).toBe(3);
  });

  it('never goes richer than it started without having gone lighter, and never above High', () => {
    expect(run('medium', times(60, 60)).changes).toEqual([]);
    const down = run('ultra', [30, 28]);
    expect(down.changes).toEqual(['high']);
    expect(run('high', times(60, 60), down.state).changes).toEqual([]);
  });

  it('stops after three changes in a session', () => {
    const r = run('ultra', [20, 20, 20, 20, 20, 20, 20, 20, 20, 20]);
    expect(r.changes).toEqual(['high', 'medium', 'low']);
    expect(run('medium', times(30, 20), { ...freshGovernor(), changes: 3 }).changes).toEqual([]);
  });
});
