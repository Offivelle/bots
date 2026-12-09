import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'offivelle-phone-'));
process.env.OFFIVELLE_HOME = home;
const { Phone } = await import('./phone.ts');
const { checkHostAndOrigin } = await import('./security.ts');
afterAll(() => rmSync(home, { recursive: true, force: true }));

/** A pretend Tailscale: signed in or not, and whether `serve` forwards to Offivelle Bots. */
function fakeTailscale(opts: { running: boolean; serving?: boolean; serveError?: string }) {
  const calls: string[][] = [];
  let serving = !!opts.serving;
  const run = async (_cmd: string, args: string[]) => {
    calls.push(args);
    if (args[0] === 'status')
      return {
        stdout: JSON.stringify({
          BackendState: opts.running ? 'Running' : 'NeedsLogin',
          Self: { DNSName: 'studio.tail1234.ts.net.' },
        }),
        stderr: '',
      };
    if (args.join(' ') === 'serve status --json')
      return {
        stdout: serving
          ? '{"Web":{"studio.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:7431"}}}}}'
          : '{}',
        stderr: '',
      };
    if (args[0] === 'serve' && args.includes('--bg')) {
      if (opts.serveError) throw Object.assign(new Error('exit 1'), { stderr: opts.serveError });
      serving = true;
    }
    if (args[0] === 'serve' && args.includes('off')) serving = false;
    return { stdout: '', stderr: '' };
  };
  return { run, calls };
}

const allowed = (host: string, origin?: string) => {
  let code = 200;
  const reply = {
    code: (c: number) => {
      code = c;
      return { send: () => undefined };
    },
  };
  const req = { headers: { host, ...(origin ? { origin } : {}) }, socket: { localPort: 7431 } };
  // biome-ignore lint/suspicious/noExplicitAny: a minimal request for the guard
  return checkHostAndOrigin(req as any, reply as any) && code === 200;
};

describe('Offivelle Bots on the phone', () => {
  it('says what to do when Tailscale is missing or signed out', async () => {
    const missing = new Phone(
      () => '?pair=p1',
      () => 0,
      fakeTailscale({ running: false }).run,
      () => null,
    );
    expect((await missing.status()).tailscale).toEqual({ state: 'missing' });
    await expect(missing.setTailscale(true)).rejects.toThrow('isn’t installed');
    const out = new Phone(
      () => '?pair=p1',
      () => 0,
      fakeTailscale({ running: false }).run,
      () => '/bin/tailscale',
    );
    expect((await out.status()).tailscale.state).toBe('stopped');
    await expect(out.setTailscale(true)).rejects.toThrow('sign in first');
  });

  it('turns on secure access through Tailscale: https name allowed, sign-in link given', async () => {
    const ts = fakeTailscale({ running: true });
    const phone = new Phone(
      () => '?pair=p1',
      () => 2,
      ts.run,
      () => '/bin/tailscale',
    );
    expect((await phone.status()).tailscale).toEqual({ state: 'ready', name: 'studio.tail1234.ts.net' });
    expect(allowed('studio.tail1234.ts.net', 'https://studio.tail1234.ts.net')).toBe(false);

    const on = await phone.setTailscale(true);
    expect(ts.calls).toContainEqual(['serve', '--bg', '--https=443', 'http://127.0.0.1:7431']);
    expect(on).toEqual({
      state: 'on',
      name: 'studio.tail1234.ts.net',
      // A one-time sign-in code, never the Mac's own key.
      url: 'https://studio.tail1234.ts.net/?pair=p1',
    });
    expect(allowed('studio.tail1234.ts.net', 'https://studio.tail1234.ts.net')).toBe(true);
    expect((await phone.status()).push.devices).toBe(2);

    // Off again: Tailscale stops forwarding, and the name is no longer answered.
    expect((await phone.setTailscale(false)).state).toBe('ready');
    expect(ts.calls).toContainEqual(['serve', '--https=443', 'off']);
    expect(allowed('studio.tail1234.ts.net', 'https://studio.tail1234.ts.net')).toBe(false);
  });

  it('passes on what Tailscale says when it refuses (e.g. https not enabled for the tailnet)', async () => {
    const ts = fakeTailscale({
      running: true,
      serveError:
        'Serve is not enabled on your tailnet. To enable, visit:\n  https://login.tailscale.com/f/serve',
    });
    const phone = new Phone(
      () => '?pair=p1',
      () => 0,
      ts.run,
      () => '/bin/tailscale',
    );
    await expect(phone.setTailscale(true)).rejects.toThrow(
      /Tailscale said: Serve is not enabled on your tailnet/,
    );
  });

  it('remembers what was on, and turns it back on when Offivelle Bots starts again', async () => {
    const ts = fakeTailscale({ running: true, serving: true });
    const first = new Phone(
      () => '?pair=p1',
      () => 0,
      ts.run,
      () => '/bin/tailscale',
    );
    await first.setTailscale(true);
    await first.setTailscale(false);
    await first.setTailscale(true);
    const again = new Phone(
      () => '?pair=p1',
      () => 0,
      ts.run,
      () => '/bin/tailscale',
    );
    await again.start();
    expect(allowed('studio.tail1234.ts.net', 'https://studio.tail1234.ts.net')).toBe(true);
  });

  it('opens Wi-Fi on this Mac’s home-network addresses, and closes it again', async () => {
    const phone = new Phone(
      () => '?pair=p1',
      () => 0,
      fakeTailscale({ running: false }).run,
      () => null,
    );
    await expect(phone.setWifi(true)).rejects.toThrow('pnpm dev:phone');
    const opened: string[] = [];
    let closed = 0;
    phone.attach(async (host) => {
      opened.push(host);
      const close = (cb: () => void) => {
        closed++;
        cb();
      };
      return { close } as unknown as Server;
    });
    await phone.setWifi(true);
    const st = await phone.status();
    expect(st.dev).toBe(false);
    expect(st.wifi.on).toBe(opened.length > 0);
    for (const ip of opened) expect(ip).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    for (const url of st.wifi.urls) expect(url).toContain('?pair=p1');
    await phone.setWifi(false);
    expect(closed).toBe(opened.length);
    expect((await phone.status()).wifi).toEqual({ on: false, urls: [] });
  });
});
