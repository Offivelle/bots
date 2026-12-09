import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autostartEntry,
  autostartFile,
  linuxOpensAtLogin,
  programToStart,
  setLinuxOpenAtLogin,
} from './autostart.ts';

// (Linux paths: not checked on Windows, where this file is never used.)
describe.skipIf(process.platform === 'win32')('open when the computer starts (Linux)', () => {
  it('uses the desktop’s own settings folder', () => {
    expect(autostartFile({}, '/home/dana')).toBe('/home/dana/.config/autostart/offivelle-bots.desktop');
    expect(autostartFile({ XDG_CONFIG_HOME: '/home/dana/.cfg' }, '/home/dana')).toBe(
      '/home/dana/.cfg/autostart/offivelle-bots.desktop',
    );
    // A setting that is not a full path is not followed.
    expect(autostartFile({ XDG_CONFIG_HOME: 'cfg' }, '/home/dana')).toBe(
      '/home/dana/.config/autostart/offivelle-bots.desktop',
    );
  });

  it('starts the AppImage file itself when the app runs from one', () => {
    expect(programToStart({}, '/opt/Offivelle Bots/offivelle-bots')).toBe(
      '/opt/Offivelle Bots/offivelle-bots',
    );
    expect(
      programToStart({ APPIMAGE: '/home/dana/Apps/Offivelle.AppImage' }, '/tmp/.mount_x/offivelle-bots'),
    ).toBe('/home/dana/Apps/Offivelle.AppImage');
  });

  it('writes a program in a folder with spaces as one quoted word', () => {
    const text = autostartEntry('/opt/Offivelle Bots/offivelle-bots');
    expect(text).toContain('Exec="/opt/Offivelle Bots/offivelle-bots"\n');
    expect(text).toContain('Type=Application\n');
    expect(text).toContain('Name=Offivelle Bots\n');
    // Signs a desktop file gives a meaning to are written as plain signs.
    expect(autostartEntry('/home/a$b/100%/app')).toContain('Exec="/home/a\\$b/100%%/app"');
  });

  it('switching it on writes the one file; switching it off removes it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-autostart-'));
    try {
      const file = join(dir, 'autostart', 'offivelle-bots.desktop');
      expect(linuxOpensAtLogin(file)).toBe(false);
      setLinuxOpenAtLogin(true, file, '/opt/Offivelle Bots/offivelle-bots');
      expect(linuxOpensAtLogin(file)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain('Exec="/opt/Offivelle Bots/offivelle-bots"');
      setLinuxOpenAtLogin(false, file);
      expect(linuxOpensAtLogin(file)).toBe(false);
      // Off twice is fine.
      setLinuxOpenAtLogin(false, file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
