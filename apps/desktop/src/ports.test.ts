import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { choosePorts, portFree } from './ports.ts';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

describe('choosing ports', () => {
  it('uses Offivelle Bots when it is already running there', async () => {
    const ports = await choosePorts(async (p) => p === 7430);
    expect(ports).toEqual({ daemon: 7430, web: 7431, attach: true });
  });

  it('takes the usual pair when it is free', async () => {
    expect(
      await choosePorts(
        async () => false,
        async () => true,
      ),
    ).toEqual({ daemon: 7430, web: 7431, attach: false });
  });

  it('moves to the next free pair instead of failing when something else holds a port', async () => {
    const busy = new Set([7430, 7441]);
    const ports = await choosePorts(
      async () => false,
      async (p) => !busy.has(p),
    );
    expect(ports).toEqual({ daemon: 7450, web: 7451, attach: false });
  });

  it('can tell a taken port from a free one', async () => {
    const server = createServer();
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    expect(await portFree(port)).toBe(false);
  });

  it('counts a port as taken when another program holds it on the IPv6 side of localhost only', async () => {
    const server = createServer();
    const listening = await new Promise<boolean>((done) => {
      server.once('error', () => done(false));
      server.listen(0, '::1', () => done(true));
    });
    // A computer without IPv6 has no such side: nothing to check there.
    if (!listening) return;
    const { port } = server.address() as { port: number };
    try {
      expect(await portFree(port)).toBe(false);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });

  it('counts a port as taken when a program listening on every address answers there', async () => {
    // On a Mac, listening on 127.0.0.1 next to such a program works: being able to listen proves nothing.
    const server = createServer();
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '0.0.0.0', r));
    const port = (server.address() as { port: number }).port;
    expect(await portFree(port)).toBe(false);
  });
});
