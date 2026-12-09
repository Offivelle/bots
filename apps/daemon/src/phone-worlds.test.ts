import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Another world on this computer (a second company or project): every world shares the Mac's one
 * Tailscale name, so this one gets its own HTTPS port from the desktop app.
 */
const home = mkdtempSync(join(tmpdir(), 'offivelle-phone-world-'));
process.env.OFFIVELLE_HOME = home;
process.env.OFFIVELLE_WORLD_ID = 'k3v9qa';
process.env.OFFIVELLE_WEB_PORT = '7441';
process.env.OFFIVELLE_PHONE_HTTPS_PORT = '8444';
const { Phone } = await import('./phone.ts');
const { checkHostAndOrigin } = await import('./security.ts');
afterAll(() => rmSync(home, { recursive: true, force: true }));

function fakeTailscale() {
  const calls: string[][] = [];
  let serving = false;
  const run = async (_cmd: string, args: string[]) => {
    calls.push(args);
    if (args[0] === 'status')
      return {
        stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'studio.tail1234.ts.net.' } }),
        stderr: '',
      };
    if (args.join(' ') === 'serve status --json')
      return {
        stdout: serving
          ? '{"Web":{"studio.tail1234.ts.net:8444":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:7441"}}}}}'
          : '{}',
        stderr: '',
      };
    if (args[0] === 'serve' && args.includes('--bg')) serving = true;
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
  const req = { headers: { host, ...(origin ? { origin } : {}) }, socket: { localPort: 7441 } };
  // biome-ignore lint/suspicious/noExplicitAny: a minimal request for the guard
  return checkHostAndOrigin(req as any, reply as any) && code === 200;
};

describe('the phone link of another world', () => {
  it('uses its own HTTPS port, and only that address is answered', async () => {
    const ts = fakeTailscale();
    const phone = new Phone(
      () => '?pair=p1',
      () => 0,
      ts.run,
      () => '/bin/tailscale',
    );
    const on = await phone.setTailscale(true);
    expect(ts.calls).toContainEqual(['serve', '--bg', '--https=8444', 'http://127.0.0.1:7441']);
    expect(on).toMatchObject({ state: 'on', url: 'https://studio.tail1234.ts.net:8444/?pair=p1' });
    expect(allowed('studio.tail1234.ts.net:8444', 'https://studio.tail1234.ts.net:8444')).toBe(true);
    // The first world's address (port 443) is not this world's.
    expect(allowed('studio.tail1234.ts.net', 'https://studio.tail1234.ts.net')).toBe(false);

    await phone.setTailscale(false);
    expect(ts.calls).toContainEqual(['serve', '--https=8444', 'off']);
    expect(allowed('studio.tail1234.ts.net:8444', 'https://studio.tail1234.ts.net:8444')).toBe(false);
  });

  it("signs in with this world's own cookie names", async () => {
    const { ADMIN_COOKIE } = await import('./security.ts');
    const { MEMBER_COOKIE } = await import('./members.ts');
    const { DEVICE_COOKIE } = await import('./devices.ts');
    expect([ADMIN_COOKIE, MEMBER_COOKIE, DEVICE_COOKIE]).toEqual([
      'mw_admin_k3v9qa',
      'mw_member_k3v9qa',
      'mw_device_k3v9qa',
    ]);
  });
});
