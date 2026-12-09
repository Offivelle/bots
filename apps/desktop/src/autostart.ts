/**
 * "Open when this computer starts" on Linux. A Mac and Windows have a switch for it that the app
 * can set (Electron's login item); a Linux desktop instead starts every program that has a small
 * file in `~/.config/autostart`. This writes or removes that one file, nothing else.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const FILE = 'offivelle-bots.desktop';

/** Where the file goes: the desktop's own settings folder ($XDG_CONFIG_HOME, usually ~/.config). */
export function autostartFile(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const config = env.XDG_CONFIG_HOME?.startsWith('/') ? env.XDG_CONFIG_HOME : join(home, '.config');
  return join(config, 'autostart', FILE);
}

/**
 * The program to start: the AppImage file itself when the app runs from one (inside, the
 * program's own path is a temporary place that is gone after a restart), else the program.
 */
export function programToStart(env: NodeJS.ProcessEnv = process.env, exe = process.execPath): string {
  return env.APPIMAGE || exe;
}

/** The file's text. The program's path is quoted as desktop files want it. */
export function autostartEntry(program: string, name = 'Offivelle Bots'): string {
  const quoted = `"${program.replace(/(["`$\\])/g, '\\$1').replace(/%/g, '%%')}"`;
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    `Exec=${quoted}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

export function linuxOpensAtLogin(file = autostartFile()): boolean {
  return existsSync(file);
}

export function setLinuxOpenAtLogin(on: boolean, file = autostartFile(), program = programToStart()): void {
  if (!on) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, autostartEntry(program));
}
