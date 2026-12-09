/**
 * Two things Windows does differently when one program starts another, put right in one place
 * for everything in this process (our own code and the libraries it uses):
 *
 * 1. A program without a console window that starts a command-line program gets a black console
 *    window flashed on screen for it, every time. The app starts such programs all day (the
 *    brains, git, tools for agents), so they are started hidden unless the caller asks otherwise
 *    (`windowsHide: false`, as the owner's own terminal does).
 *
 * 2. Stopping a program stops only that one. A brain started through its `.cmd` file, or a tool
 *    that started helpers, would leave those running. So stopping a program stops its whole
 *    family (`taskkill /T`), which is what "Stop" and the kill switch promise.
 *
 * On other systems `quietWindows()` changes nothing.
 */
import childProcess, { ChildProcess, type SpawnOptions } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';

/**
 * The same arguments, with "start hidden" added to the options (made if there are none), for any
 * of spawn, spawnSync, execFile, execFileSync, exec, execSync and fork. A caller's own choice wins.
 */
export function hiddenArgs(args: readonly unknown[]): unknown[] {
  const list = [...args];
  let at = list.findIndex((a, i) => i > 0 && a !== null && typeof a === 'object' && !Array.isArray(a));
  if (at === -1) {
    // No options given: they go before the callback (exec, execFile), or last.
    const callback = list.findIndex((a) => typeof a === 'function');
    at = callback === -1 ? list.length : callback;
    // (cmd, undefined) and (cmd, null): the options take the empty place.
    while (at > 1 && list[at - 1] == null) at -= 1;
    list.splice(at, callback === -1 ? list.length - at : callback - at, {});
  }
  list[at] = { windowsHide: true, ...(list[at] as SpawnOptions) };
  return list;
}

const STARTERS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'] as const;
type Starter = (...args: unknown[]) => unknown;
let done = false;

/** Call once, first thing, in a process that starts other programs. Does nothing off Windows. */
export function quietWindows(platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32' || done) return;
  done = true;
  const cp = childProcess as unknown as Record<string, Starter>;
  for (const name of STARTERS) {
    const original = cp[name] as Starter & { [promisify.custom]?: Starter };
    const hidden: Starter & { [promisify.custom]?: Starter } = (...args) =>
      original.apply(childProcess, hiddenArgs(args));
    // exec and execFile have their own promise form (it answers { stdout, stderr }): keep it.
    const promised = original[promisify.custom];
    if (promised) hidden[promisify.custom] = (...args) => promised.apply(childProcess, hiddenArgs(args));
    cp[name] = hidden;
  }
  const spawn = cp.spawn as unknown as typeof childProcess.spawn;
  const kill = ChildProcess.prototype.kill;
  ChildProcess.prototype.kill = function (this: ChildProcess, signal?: NodeJS.Signals | number): boolean {
    // Signal 0 only asks "are you there?".
    if (signal === 0 || !this.pid || this.exitCode !== null || this.signalCode !== null) {
      return kill.call(this, signal);
    }
    try {
      const sweep = spawn('taskkill', ['/pid', String(this.pid), '/T', '/F'], { stdio: 'ignore' });
      const fallBack = () => {
        if (this.exitCode === null && this.signalCode === null) kill.call(this, signal);
      };
      sweep.once('error', fallBack);
      sweep.once('exit', (code) => {
        if (code !== 0) fallBack();
      });
      return true;
    } catch {
      return kill.call(this, signal);
    }
  };
  syncBuiltinESMExports();
}
