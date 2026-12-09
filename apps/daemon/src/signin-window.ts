import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanClaudeEnv, paths } from '@offivelle/runtime';

/**
 * Sign-in to Claude on Windows. On a Mac and on Linux the sign-in runs in a small terminal on
 * the setup screen (terminal.ts); that terminal needs things Windows does not have. So on
 * Windows Claude Code's own sign-in opens in a console window of its own: the owner signs in
 * on claude.ai as usual, and the setup screen keeps asking Claude Code whether it is signed in.
 *
 * As everywhere: the app only starts Claude Code's own sign-in. It never sees or stores the login.
 */

/** The small script the window runs: the sign-in, then a line saying the window can be closed. */
export function signInScript(argv: readonly string[], title: string): string {
  // In a .cmd file a percent sign starts a variable; none of these words should.
  const word = (w: string) => (/[\s&()^|<>"]/.test(w) ? `"${w.replace(/"/g, '')}"` : w).replace(/%/g, '%%');
  return [
    '@echo off',
    `title ${title.replace(/[&|<>^%"]/g, '')}`,
    argv.map(word).join(' '),
    'echo.',
    'echo You can close this window and go back to Offivelle Bots.',
    'pause >nul',
    '',
  ].join('\r\n');
}

/** Opens the window. Resolves once Windows has started it (not when the owner has signed in). */
export function openSignInWindow(
  argv: readonly string[] = ['claude', 'auth', 'login', '--claudeai'],
  title = 'Sign in to Claude',
): Promise<void> {
  const dir = paths().runtime;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'sign-in.cmd');
  writeFileSync(file, signInScript(argv, title));
  return new Promise((resolve, reject) => {
    // "detached" gives the program a console window of its own on Windows; it must be seen.
    const child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', file], {
      detached: true,
      windowsHide: false,
      stdio: 'ignore',
      cwd: paths().home,
      env: cleanClaudeEnv(true),
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
