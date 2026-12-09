/**
 * A tiny real program that starts another one, for the tests on Windows.
 *
 * On a Mac and on Linux the stand-in for `claude` or `codex` is a two-line script in the test
 * world's own bin folder. Windows cannot start a script as a program (only .exe files), so there
 * the stand-in has to be a real program: a copy of Node itself with a few lines built in (Node's
 * "single executable" feature). Started as `claude.exe`, it reads `claude.launch.json` next to
 * itself, which names the program and arguments to run, runs that with whatever it was given,
 * and ends with the same result.
 *
 * It is built once per test run (Playwright's global setup) and each test world links to it.
 * `E2E_LAUNCHER=1` uses it on a Mac or Linux as well, to try the same path there.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.platform === 'win32' ? '.exe' : '';

/** Whether this test run uses the launcher instead of a script. */
export const USE_LAUNCHER = process.platform === 'win32' || !!process.env.E2E_LAUNCHER;

/** Where the built launcher is kept for this version of Node. */
export function launcherPath(): string {
  return join(tmpdir(), 'mw-e2e-launcher', `${process.version}-${process.arch}`, `launcher${EXE}`);
}

const MAIN = `
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const me = process.execPath.replace(/\\.exe$/i, '');
let plan;
try {
  plan = JSON.parse(readFileSync(me + '.launch.json', 'utf8'));
} catch (err) {
  process.stderr.write('launcher: no ' + me + '.launch.json\\n');
  process.exit(127);
}
const result = spawnSync(plan.program, [...plan.args, ...process.argv.slice(2)], {
  stdio: 'inherit',
  windowsHide: true,
});
if (result.error) {
  process.stderr.write('launcher: ' + result.error.message + '\\n');
  process.exit(127);
}
process.exit(result.status === null ? 1 : result.status);
`;

/** Node's tool that puts the built-in lines into the copy (already among the project's packages). */
function postject(): string {
  const store = join(REPO, 'node_modules', '.pnpm');
  const dir = readdirSync(store).find((name) => name.startsWith('postject@'));
  if (!dir) throw new Error('the postject package is not installed (pnpm install)');
  return join(store, dir, 'node_modules', 'postject', 'dist', 'cli.js');
}

/** Builds the launcher if this version of Node has none yet. Returns where it is. */
export function buildLauncher(): string {
  const out = launcherPath();
  if (existsSync(out)) return out;
  const dir = dirname(out);
  const work = join(dir, `build-${process.pid}`);
  mkdirSync(work, { recursive: true });
  try {
    writeFileSync(join(work, 'main.cjs'), MAIN);
    writeFileSync(
      join(work, 'sea.json'),
      JSON.stringify({
        main: join(work, 'main.cjs'),
        output: join(work, 'main.blob'),
        disableExperimentalSEAWarning: true,
      }),
    );
    execFileSync(process.execPath, ['--experimental-sea-config', join(work, 'sea.json')], { stdio: 'pipe' });
    const exe = join(work, `launcher${EXE}`);
    copyFileSync(process.execPath, exe);
    if (process.platform === 'darwin') {
      // A Mac's Node may hold two programs in one file (Apple silicon and Intel): keep this Mac's.
      const kinds = execFileSync('lipo', ['-archs', exe], { encoding: 'utf8' }).trim().split(/\s+/);
      const mine = process.arch === 'arm64' ? 'arm64' : 'x86_64';
      if (kinds.length > 1) execFileSync('lipo', [exe, '-thin', mine, '-output', exe], { stdio: 'pipe' });
    }
    // A Mac's copy of Node is signed: the signature goes before the change and a plain one comes after.
    if (process.platform === 'darwin')
      execFileSync('codesign', ['--remove-signature', exe], { stdio: 'pipe' });
    execFileSync(
      process.execPath,
      [
        postject(),
        exe,
        'NODE_SEA_BLOB',
        join(work, 'main.blob'),
        '--sentinel-fuse',
        'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
        ...(process.platform === 'darwin' ? ['--macho-segment-name', 'NODE_SEA'] : []),
      ],
      { stdio: 'pipe' },
    );
    if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', exe], { stdio: 'pipe' });
    // Another worker may have finished first: theirs is as good.
    if (!existsSync(out)) copyFileSync(exe, out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return out;
}

/**
 * Puts a program called `name` into `bin` that runs `program` with `args` (and then whatever
 * arguments it is started with).
 */
export function writeLauncher(bin: string, name: string, program: string, args: string[]): void {
  const file = join(bin, `${name}${EXE}`);
  if (!existsSync(file)) {
    const built = buildLauncher();
    try {
      linkSync(built, file); // the same file under another name: nothing is copied
    } catch {
      copyFileSync(built, file);
    }
  }
  writeFileSync(join(bin, `${name}.launch.json`), JSON.stringify({ program, args }));
}

/** Playwright's global setup: build it once, before any test world needs it. */
export default function globalSetup(): void {
  if (USE_LAUNCHER) buildLauncher();
}
