import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test as base, expect } from '@playwright/test';
import { daemonStops, freePorts, startWorld } from './harness.ts';

/** A folder that stands in for one computer's data. */
function freshHome() {
  const root = mkdtempSync(join(tmpdir(), 'mw-e2e-start-'));
  const home = join(root, 'world');
  mkdirSync(join(home, 'runtime'), { recursive: true });
  return { root, home, vault: join(root, 'vault') };
}

function occupy(port: number): Promise<Server> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => done(server));
  });
}

base.describe('the daemon refuses to start for a reason it can name', () => {
  base('a port another program uses: one plain line and its own exit code, no crash', async () => {
    const { root, home, vault } = freshHome();
    const [daemonPort, webPort] = await freePorts();
    const other = await occupy(daemonPort);
    try {
      const { code, out } = await daemonStops({
        HOME: root,
        OFFIVELLE_HOME: home,
        OFFIVELLE_VAULT: vault,
        OFFIVELLE_DAEMON_PORT: String(daemonPort),
        OFFIVELLE_WEB_PORT: String(webPort),
        OFFIVELLE_SERVE_WEB: '1',
      });
      expect(code).toBe(76);
      expect(out).toContain(`port ${daemonPort} is already used by another program`);
      expect(out).not.toMatch(/at .*\.ts:\d+/); // no stack trace for something this ordinary
    } finally {
      other.close();
    }
  });

  base(
    'a company another copy of the app already runs: the second steps back, the first carries on',
    async () => {
      const world = await startWorld();
      try {
        // The second copy would get its own ports (the app moves to free ones): the data is what matters.
        const [daemonPort, webPort] = await freePorts();
        const { code, out } = await daemonStops({
          HOME: dirname(world.home),
          OFFIVELLE_HOME: world.home,
          OFFIVELLE_VAULT: world.vault,
          OFFIVELLE_DAEMON_PORT: String(daemonPort),
          OFFIVELLE_WEB_PORT: String(webPort),
          OFFIVELLE_SERVE_WEB: '1',
        });
        expect(code).toBe(78);
        expect(out).toContain('another copy of Offivelle Bots is already running this company');
        expect(out).not.toMatch(/at .*\.ts:\d+/);
        // The first one never noticed, and still holds the company.
        expect((await world.call<{ ok: boolean; instance: string }>('GET', '/v1/health')).ok).toBe(true);
        const claim = JSON.parse(readFileSync(join(world.home, 'runtime', 'daemon.json'), 'utf8')) as {
          id: string;
        };
        expect((await world.call<{ instance: string }>('GET', '/v1/health')).instance).toBe(claim.id);
      } finally {
        await world.stop();
      }
    },
  );

  base('a data file that is not a database: its own exit code, and the file is left alone', async () => {
    const { root, home, vault } = freshHome();
    const [daemonPort, webPort] = await freePorts();
    writeFileSync(join(home, 'world.db'), 'this is not a database, it is a damaged file\n'.repeat(200));
    const { code, out } = await daemonStops({
      HOME: root,
      OFFIVELLE_HOME: home,
      OFFIVELLE_VAULT: vault,
      OFFIVELLE_DAEMON_PORT: String(daemonPort),
      OFFIVELLE_WEB_PORT: String(webPort),
    });
    expect(code).toBe(77);
    expect(out).toContain("the company's data file can't be opened");
    expect(readFileSync(join(home, 'world.db'), 'utf8')).toContain('this is not a database');
  });
});

base('a damaged sign-in file is set aside and the world still opens', async ({ page }) => {
  const again = await startWorld({
    prepare: (home) => writeFileSync(join(home, 'runtime', 'tokens.json'), '{"admin":"cut off in the mid'),
  });
  try {
    expect(again.token).toMatch(/.{20,}/);
    expect(readdirSync(join(again.home, 'runtime')).some((f) => f.startsWith('tokens.json.broken-'))).toBe(
      true,
    );
    await page.goto(again.link);
    await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  } finally {
    await again.stop();
  }
});

base(
  'the world answers on both sides of "localhost", so another program with the same port number can’t take its place',
  async () => {
    const world = await startWorld();
    try {
      const port = new URL(world.link).port;
      const v4 = await fetch(`http://127.0.0.1:${port}/`);
      expect(v4.status).toBe(200);
      let v6: Response | null = null;
      try {
        v6 = await fetch(`http://[::1]:${port}/`);
      } catch {
        v6 = null; // a computer without IPv6: there is no other side
      }
      if (v6) {
        expect(v6.status).toBe(200);
        expect(await v6.text()).toContain('Offivelle Bots');
      }
    } finally {
      await world.stop();
    }
  },
);
