import { describe, expect, it } from 'vitest';
import { Awake, offerMove } from './habits.ts';

describe('staying awake while the team works', () => {
  it('holds sleep back only while someone works and the owner wants it, and lets go after', () => {
    const calls: string[] = [];
    let next = 7;
    const awake = new Awake({
      start: () => {
        calls.push('start');
        next += 1;
        return next;
      },
      stop: (id) => calls.push(`stop ${id}`),
    });
    awake.set(true, 0);
    awake.set(false, 3);
    expect(calls).toEqual([]);
    awake.set(true, 2);
    awake.set(true, 1); // still working: not started twice
    expect(calls).toEqual(['start']);
    expect(awake.on).toBe(true);
    awake.set(true, 0); // the work is done
    expect(calls).toEqual(['start', 'stop 8']);
    awake.set(true, 1);
    awake.set(false, 1); // switched off while working
    expect(calls).toEqual(['start', 'stop 8', 'start', 'stop 9']);
    expect(awake.on).toBe(false);
  });
});

describe('offering to move into Applications', () => {
  const base = {
    packaged: true,
    platform: 'darwin',
    inApplications: false,
    path: '/Users/dana/Downloads/Offivelle Bots.app',
    asked: false,
    unattended: false,
  };
  it('asks once, on a Mac, when the packaged app is somewhere else', () => {
    expect(offerMove(base)).toBe(true);
    expect(offerMove({ ...base, asked: true })).toBe(false);
    expect(offerMove({ ...base, inApplications: true })).toBe(false);
    expect(offerMove({ ...base, packaged: false })).toBe(false);
    expect(offerMove({ ...base, platform: 'win32' })).toBe(false);
    expect(offerMove({ ...base, unattended: true })).toBe(false);
  });
  it('asks every time when started straight from the disk image', () => {
    expect(offerMove({ ...base, asked: true, path: '/Volumes/Offivelle Bots/Offivelle Bots.app' })).toBe(
      true,
    );
  });
});
