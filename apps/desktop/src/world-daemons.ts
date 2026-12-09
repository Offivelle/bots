import { DAEMON_EXIT } from './restore.ts';
import type { WorldEntry } from './worlds.ts';

/**
 * The daemons of the owner's other projects (every world but the first, whose daemon main.ts
 * starts as it always has). Each runs on its own ports with its own data folder; one that fails
 * never takes the app or another project down — it is marked, and the owner is told.
 */

export type WorldStatus = 'starting' | 'running' | 'paused' | 'stopped' | 'crashed' | 'damaged' | 'elsewhere';

/** What main.ts gets from utilityProcess.fork (a stand-in in tests). */
export interface Child {
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  once(event: 'exit', listener: (code: number | null) => void): unknown;
  postMessage(message: unknown): void;
  kill(): unknown;
}

export interface WorldDaemonDeps {
  /** Starts that world's daemon. */
  fork(world: WorldEntry): Child;
  /** Whether that world's daemon answers on its ports (as itself). */
  healthy(world: WorldEntry): Promise<boolean>;
  /** The next free pair of ports above `after` (another program took this world's). */
  freePorts(after: number): Promise<{ daemon: number; web: number }>;
  /** The world moved to other ports: remember them. */
  savePorts(id: string, ports: { daemon: number; web: number }): void;
  log(line: string): void;
  /** Tell the owner (a notification): this project stopped, and why. */
  notify(world: WorldEntry, why: 'crashed' | 'damaged' | 'elsewhere'): void;
  /** A status changed (the menu bar and the switcher show it). */
  changed(): void;
  wait?(ms: number): Promise<void>;
  now?(): number;
}

interface Run {
  world: WorldEntry;
  child: Child | null;
  status: WorldStatus;
  crashes: number[];
  portMoves: number;
  elsewhereTries: number;
  stopping: boolean;
}

export class WorldDaemons {
  private runs = new Map<string, Run>();
  private wait: (ms: number) => Promise<void>;
  private now: () => number;

  constructor(private deps: WorldDaemonDeps) {
    this.wait = deps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = deps.now ?? Date.now;
  }

  status(id: string): WorldStatus {
    return this.runs.get(id)?.status ?? 'stopped';
  }

  /** The world as its daemon runs it now (its ports may have moved). */
  world(id: string): WorldEntry | undefined {
    return this.runs.get(id)?.world;
  }

  /** Whether any daemon is still running (the app waits for them when it quits). */
  anyRunning(): boolean {
    return [...this.runs.values()].some((r) => r.child !== null);
  }

  /** Starts (or resumes) a world's daemon; nothing happens when it already runs. */
  start(world: WorldEntry): void {
    if (world.legacy || !world.home || !world.ports)
      throw new Error('only another project has a daemon here');
    const run = this.runs.get(world.id);
    if (run?.child) return;
    const fresh: Run = run ?? {
      world,
      child: null,
      status: 'starting',
      crashes: [],
      portMoves: 0,
      elsewhereTries: 0,
      stopping: false,
    };
    fresh.world = { ...world, ...(run ? { ports: run.world.ports } : {}), paused: false };
    fresh.stopping = false;
    fresh.crashes = [];
    fresh.portMoves = 0;
    fresh.elsewhereTries = 0;
    this.runs.set(world.id, fresh);
    this.spawn(fresh);
  }

  private spawn(run: Run): void {
    if (run.stopping) return;
    let child: Child;
    try {
      child = this.deps.fork(run.world);
    } catch (err) {
      this.deps.log(`[${run.world.id}] couldn't start: ${(err as Error).message}`);
      this.set(run, 'crashed');
      this.deps.notify(run.world, 'crashed');
      return;
    }
    run.child = child;
    this.set(run, 'starting');
    child.on('exit', (code) => void this.exited(run, child, code));
    void this.watchHealth(run, child);
  }

  /** Marks it running once it answers (up to a minute: a first start sets up its folders). */
  private async watchHealth(run: Run, child: Child): Promise<void> {
    for (let i = 0; i < 240 && run.child === child; i++) {
      if (await this.deps.healthy(run.world)) {
        if (run.child === child && run.status === 'starting') this.set(run, 'running');
        return;
      }
      await this.wait(250);
    }
  }

  private async exited(run: Run, child: Child, code: number | null): Promise<void> {
    if (run.child !== child) return;
    run.child = null;
    const name = run.world.id;
    this.deps.log(`[${name}] daemon exited (${code})`);
    if (run.stopping) {
      this.set(run, run.status === 'paused' ? 'paused' : 'stopped');
      return;
    }
    // Endings the daemon chose itself: none is a crash, and starting it again as it was would
    // only repeat them.
    if (code === DAEMON_EXIT.portBusy) {
      run.portMoves += 1;
      if (run.portMoves > 3) return this.stopWith(run, 'crashed');
      const next = await this.deps.freePorts((run.world.ports?.daemon ?? 7430) + 10);
      this.deps.log(`[${name}] its ports are taken: moving to ${next.daemon}/${next.web}`);
      run.world = { ...run.world, ports: next };
      this.deps.savePorts(name, next);
      return this.spawn(run);
    }
    if (code === DAEMON_EXIT.worldUnreadable) return this.stopWith(run, 'damaged');
    if (code === DAEMON_EXIT.alreadyRunning) {
      // Right after a restart that is its own old daemon still closing: try again a few times.
      run.elsewhereTries += 1;
      if (run.elsewhereTries > 3) return this.stopWith(run, 'elsewhere');
      await this.wait(1500);
      return this.spawn(run);
    }
    if (code === DAEMON_EXIT.restart) return this.spawn(run);
    const now = this.now();
    run.crashes.push(now);
    while (run.crashes.length && now - (run.crashes[0] ?? 0) > 60_000) run.crashes.shift();
    if (run.crashes.length > 3) return this.stopWith(run, 'crashed');
    this.set(run, 'starting');
    await this.wait(1000 * run.crashes.length);
    this.spawn(run);
  }

  private stopWith(run: Run, why: 'crashed' | 'damaged' | 'elsewhere'): void {
    this.set(run, why);
    this.deps.notify(run.world, why);
  }

  /** Asks its daemon to stop and waits up to 4 seconds; `pause`: the owner paused this project. */
  stop(id: string, pause = false): Promise<void> {
    const run = this.runs.get(id);
    if (!run) return Promise.resolve();
    run.stopping = true;
    if (pause) this.set(run, 'paused');
    const child = run.child;
    if (!child) {
      if (!pause && run.status !== 'paused') this.set(run, 'stopped');
      return Promise.resolve();
    }
    return new Promise((done) => {
      const hard = setTimeout(() => {
        child.kill();
        done();
      }, 4000);
      child.once('exit', () => {
        clearTimeout(hard);
        done();
      });
      try {
        child.postMessage({ t: 'shutdown' });
      } catch {
        child.kill();
      }
    });
  }

  /** Stops every daemon (the app is quitting or updating). */
  stopAll(): Promise<void> {
    return Promise.all([...this.runs.keys()].map((id) => this.stop(id))).then(() => undefined);
  }

  private set(run: Run, status: WorldStatus): void {
    if (run.status === status) return;
    run.status = status;
    this.deps.changed();
  }
}
