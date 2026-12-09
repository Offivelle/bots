import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'offivelle-devices-'));
process.env.OFFIVELLE_HOME = home;
const { Devices, deviceName, viaOf } = await import('./devices.ts');
afterAll(() => rmSync(home, { recursive: true, force: true }));
afterEach(() => vi.useRealTimers());

describe('signed-in phones', () => {
  it('names a phone from its browser, and says how it reached the Mac', () => {
    expect(
      deviceName(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('iPhone · Safari');
    expect(
      deviceName(
        'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Mobile Safari/537.36',
      ),
    ).toBe('Android · Chrome');
    expect(deviceName(undefined)).toBe('Browser');
    expect(viaOf('studio.tail1234.ts.net')).toBe('tailscale');
    expect(viaOf('100.101.2.3:7421')).toBe('tailscale');
    expect(viaOf('192.168.1.20:7421')).toBe('wifi');
    expect(viaOf('my-mac.local:7421')).toBe('wifi');
    expect(viaOf('example.com')).toBe('other');
  });

  it('keeps only hashes, owner-only; a key unused for 30 days stops working', () => {
    const devices = new Devices();
    const { token, device } = devices.signIn('iPhone Safari/1', 'wifi');
    expect(devices.byToken(token)?.id).toBe(device.id);
    expect(devices.byToken('not-a-key')).toBeUndefined();
    const file = join(home, 'runtime', 'devices.json');
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600); // (Windows has no such permission bits)
    expect(JSON.stringify(new Devices().list())).not.toContain(token);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    expect(devices.byToken(token)).toBeUndefined();
    expect(devices.list()).toHaveLength(0);
  });

  it('a sign-in code works once, and not after 10 minutes', () => {
    const devices = new Devices();
    const code = devices.pairingCode();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    expect(() => devices.pair(code, undefined, 'wifi')).toThrow('expired');
    const fresh = devices.pairingCode();
    expect(fresh).not.toBe(code);
    expect(devices.pair(fresh, undefined, 'wifi').device.via).toBe('wifi');
    expect(() => devices.pair(fresh, undefined, 'wifi')).toThrow('used already');
  });
});
