import childProcess, { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { hiddenArgs, quietWindows } from './windows.ts';

describe('starting programs hidden (Windows)', () => {
  const cb = () => {};

  it('adds "hidden" to the options, wherever they are', () => {
    expect(hiddenArgs(['git', ['status'], { cwd: '/x' }])).toEqual([
      'git',
      ['status'],
      { windowsHide: true, cwd: '/x' },
    ]);
    expect(hiddenArgs(['git', { cwd: '/x' }])).toEqual(['git', { windowsHide: true, cwd: '/x' }]);
    expect(hiddenArgs(['git status', { cwd: '/x' }, cb])).toEqual([
      'git status',
      { windowsHide: true, cwd: '/x' },
      cb,
    ]);
  });

  it('makes the options when there are none, before the callback', () => {
    expect(hiddenArgs(['git'])).toEqual(['git', { windowsHide: true }]);
    expect(hiddenArgs(['git', ['status']])).toEqual(['git', ['status'], { windowsHide: true }]);
    expect(hiddenArgs(['git', ['status'], cb])).toEqual(['git', ['status'], { windowsHide: true }, cb]);
    expect(hiddenArgs(['git status', cb])).toEqual(['git status', { windowsHide: true }, cb]);
    expect(hiddenArgs(['git', ['status'], undefined])).toEqual(['git', ['status'], { windowsHide: true }]);
    expect(hiddenArgs(['git', undefined, undefined])).toEqual(['git', { windowsHide: true }]);
    expect(hiddenArgs(['git', ['status'], undefined, cb])).toEqual([
      'git',
      ['status'],
      { windowsHide: true },
      cb,
    ]);
  });

  it('leaves a caller’s own choice alone (the owner’s terminal is meant to be seen)', () => {
    expect(hiddenArgs(['cmd', [], { windowsHide: false }])).toEqual(['cmd', [], { windowsHide: false }]);
  });

  it('changes nothing on a Mac or on Linux', () => {
    const before = childProcess.spawn;
    quietWindows('darwin');
    quietWindows('linux');
    expect(childProcess.spawn).toBe(before);
  });
});

describe.runIf(process.platform === 'win32')('on Windows itself', () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const until = async (ok: () => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    return ok();
  };

  it('programs still start and answer, and stopping one stops the programs it started', async () => {
    quietWindows();
    // The promise form of execFile still answers { stdout, stderr }.
    const { stdout } = await promisify(execFile)(process.execPath, ['-e', 'console.log("hello")']);
    expect(stdout.trim()).toBe('hello');

    const dir = mkdtempSync(join(tmpdir(), 'mw-family-'));
    try {
      const pidFile = join(dir, 'grandchild.pid');
      const parent = join(dir, 'parent.mjs');
      writeFileSync(
        parent,
        `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(kid.pid));
setInterval(() => {}, 1000);
`,
      );
      const child = spawn(process.execPath, [parent], { stdio: 'ignore' });
      let grandchild = 0;
      expect(
        await until(() => {
          try {
            grandchild = Number(readFileSync(pidFile, 'utf8'));
          } catch {
            grandchild = 0;
          }
          return grandchild > 0;
        }),
      ).toBe(true);
      expect(alive(grandchild)).toBe(true);
      child.kill();
      expect(await until(() => child.exitCode !== null || child.signalCode !== null)).toBe(true);
      expect(await until(() => !alive(grandchild))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
