import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { DAEMON_EXIT } from './restore.ts';
import { type Child, type WorldDaemonDeps, WorldDaemons } from './world-daemons.ts';
import type { WorldEntry } from './worlds.ts';

/** A stand-in daemon: exits when told, answers "healthy" when the test says so. */
class FakeChild extends EventEmitter implements Child {
  messages: unknown[] = [];
  killed = false;
  postMessage(m: unknown) {
    this.messages.push(m);
    if ((m as { t?: string }).t === 'shutdown') setImmediate(() => this.emit('exit', 0));
  }
  kill() {
    this.killed = true;
    setImmediate(() => this.emit('exit', null));
    return true;
  }
  exit(code: number | null) {
    this.emit('exit', code);
  }
}

const world = (id = 'p7h2md'): WorldEntry => ({
  id,
  companyId: 'c1x8ab',
  project: 'Website',
  home: `/h/worlds/${id}`,
  vault: '/v/Offivelle Vault – Acme – Website',
  ports: { daemon: 7440, web: 7441 },
  paused: false,
});

function setup(opts: { healthy?: boolean } = {}) {
  const children: FakeChild[] = [];
  const notes: string[] = [];
  const saved: Array<[string, unknown]> = [];
  const forked: WorldEntry[] = [];
  let healthy = opts.healthy ?? true;
  let clock = 0;
  const deps: WorldDaemonDeps = {
    fork: (w) => {
      forked.push(w);
      const c = new FakeChild();
      children.push(c);
      return c;
    },
    healthy: async () => healthy,
    freePorts: async (after) => ({ daemon: after, web: after + 1 }),
    savePorts: (id, p) => saved.push([id, p]),
    log: () => undefined,
    notify: (w, why) => notes.push(`${w.id}:${why}`),
    changed: () => undefined,
    wait: async () => undefined,
    now: () => clock,
  };
  const daemons = new WorldDaemons(deps);
  const tick = () => new Promise((r) => setImmediate(r));
  return {
    daemons,
    children,
    notes,
    saved,
    forked,
    tick,
    setHealthy: (h: boolean) => {
      healthy = h;
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("the other projects' daemons", () => {
  it('starts one, and marks it running once it answers', async () => {
    const t = setup();
    t.daemons.start(world());
    expect(t.daemons.status('p7h2md')).toBe('starting');
    await t.tick();
    expect(t.daemons.status('p7h2md')).toBe('running');
    // Starting it again while it runs does nothing.
    t.daemons.start(world());
    expect(t.children).toHaveLength(1);
  });

  it('refuses the first world (main.ts starts that one, exactly as before)', () => {
    const t = setup();
    expect(() => t.daemons.start({ ...world(), legacy: true })).toThrow();
  });

  it('a crash restarts it; four in a minute stop only this project, and say so', async () => {
    const t = setup();
    t.daemons.start(world());
    for (let i = 0; i < 4; i++) {
      t.children.at(-1)?.exit(1);
      await t.tick();
      await t.tick();
    }
    expect(t.daemons.status('p7h2md')).toBe('crashed');
    expect(t.notes).toEqual(['p7h2md:crashed']);
    expect(t.children).toHaveLength(4);
  });

  it('crashes far apart are each forgiven', async () => {
    const t = setup();
    t.daemons.start(world());
    for (let i = 0; i < 6; i++) {
      t.children.at(-1)?.exit(1);
      await t.tick();
      await t.tick();
      t.advance(61_000);
    }
    expect(t.daemons.status('p7h2md')).not.toBe('crashed');
    expect(t.notes).toEqual([]);
  });

  it('its ports taken: moves to the next free pair and remembers it', async () => {
    const t = setup();
    t.daemons.start(world());
    t.children[0]?.exit(DAEMON_EXIT.portBusy);
    await t.tick();
    await t.tick();
    expect(t.saved).toEqual([['p7h2md', { daemon: 7450, web: 7451 }]]);
    expect(t.forked.at(-1)?.ports).toEqual({ daemon: 7450, web: 7451 });
    expect(t.daemons.world('p7h2md')?.ports).toEqual({ daemon: 7450, web: 7451 });
  });

  it('a damaged data file or another copy running: stopped and told, never retried forever', async () => {
    const t = setup();
    t.daemons.start(world('aaaaa1'));
    t.children[0]?.exit(DAEMON_EXIT.worldUnreadable);
    await t.tick();
    expect(t.daemons.status('aaaaa1')).toBe('damaged');
    t.daemons.start(world('bbbbb2'));
    for (let i = 0; i < 4; i++) {
      t.children.at(-1)?.exit(DAEMON_EXIT.alreadyRunning);
      await t.tick();
      await t.tick();
    }
    expect(t.daemons.status('bbbbb2')).toBe('elsewhere');
    expect(t.notes).toEqual(['aaaaa1:damaged', 'bbbbb2:elsewhere']);
  });

  it('pause asks the daemon to stop, and resume starts it again', async () => {
    const t = setup();
    t.daemons.start(world());
    await t.tick();
    await t.daemons.stop('p7h2md', true);
    expect(t.children[0]?.messages).toEqual([{ t: 'shutdown' }]);
    await t.tick();
    expect(t.daemons.status('p7h2md')).toBe('paused');
    expect(t.daemons.anyRunning()).toBe(false);
    t.daemons.start(world());
    await t.tick();
    expect(t.daemons.status('p7h2md')).toBe('running');
    expect(t.children).toHaveLength(2);
  });

  it('quitting stops them all', async () => {
    const t = setup();
    t.daemons.start(world('aaaaa1'));
    t.daemons.start(world('bbbbb2'));
    await t.daemons.stopAll();
    await t.tick();
    expect(t.daemons.anyRunning()).toBe(false);
    expect(t.children.every((c) => c.messages.length === 1)).toBe(true);
  });
});
