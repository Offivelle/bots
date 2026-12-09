/**
 * Prepares the desktop app in apps/desktop/stage/ — the folder Electron runs and electron-builder
 * packages:
 *   daemon.mjs    the Offivelle daemon (apps/daemon) as one file (esbuild)
 *   main.cjs      Electron's main process: window, menu-bar icon, starts the daemon
 *   preload.cjs   the small bridge the world page gets (window.offivelle)
 *   node_modules  the native modules, installed with npm just for the app and rebuilt for
 *                 Electron — kept apart from the pnpm workspace, whose copies serve plain Node
 *   native/offivelle-speech  on-device speech to text for voice conversations (Swift, macOS only)
 *   native/offivelle-gpu     how much memory local AI may use on the GPU (Swift, macOS only)
 *   native/offivelle-voice   the natural voice for conversations, and hearing Telegram voice notes (Swift + FluidAudio, Apple silicon only)
 * The web app is built by Vite (apps/web/dist) and shipped as a resource (electron-builder.yml).
 *
 *   pnpm --filter @offivelle/desktop bundle
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { rebuild } from '@electron/rebuild';
import { build } from 'esbuild';
import { ensureFluidAudio, voicePackage } from './voice-deps.ts';

const here = join(import.meta.dirname, '..');
const repo = join(here, '..', '..');
const stage = join(here, 'stage');
const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')) as {
  productName: string;
  version: string;
  description: string;
  license: string;
};
const electronVersion = (require('electron/package.json') as { version: string }).version;
const daemonDeps = JSON.parse(readFileSync(join(repo, 'apps/daemon/package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
};

/** Native modules: installed in the stage (not bundled) and rebuilt for Electron. */
const NATIVE = ['better-sqlite3'];
const OPTIONAL = ['bufferutil', 'utf-8-validate', 'node-pty'];

rmSync(join(stage, 'daemon.mjs'), { force: true });
mkdirSync(stage, { recursive: true });

await build({
  entryPoints: [join(repo, 'apps/daemon/src/index.ts')],
  outfile: join(stage, 'daemon.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: 'linked',
  external: [...NATIVE, ...OPTIONAL],
  // gltf-transform's image helpers load sharp (a native module the app doesn't ship) as soon as
  // the daemon starts; the daemon never decodes images (rig.ts keeps solid textures).
  alias: { 'ndarray-pixels': join(here, 'scripts', 'no-pixels.mjs') },
  // Some dependencies still use require() and __dirname: give them both in an ES module.
  banner: {
    js: [
      "import { createRequire as __mwRequire } from 'node:module';",
      "import { fileURLToPath as __mwPath } from 'node:url';",
      "import { dirname as __mwDir } from 'node:path';",
      'const require = __mwRequire(import.meta.url);',
      'const __filename = __mwPath(import.meta.url);',
      'const __dirname = __mwDir(__filename);',
    ].join('\n'),
  },
  logLevel: 'warning',
});

// A native module in the daemon's bundle stops the app at launch: the daemon crashes, the window waits.
if (readFileSync(join(stage, 'daemon.mjs'), 'utf8').includes('node_modules/sharp/'))
  throw new Error('daemon.mjs bundles sharp: the packaged daemon would crash at launch');

for (const [entry, file] of [
  ['src/main.ts', 'main.cjs'],
  ['src/preload.ts', 'preload.cjs'],
] as const) {
  await build({
    entryPoints: [join(here, entry)],
    outfile: join(stage, file),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    logLevel: 'warning',
  });
}
// (icon.png is the tray picture on Windows and Linux.)
for (const icon of ['trayTemplate.png', 'trayTemplate@2x.png', 'icon.png']) {
  copyFileSync(join(here, 'build', icon), join(stage, icon));
}

// Small Swift tools (they need Xcode's command-line tools), built for Apple silicon and Intel in
// one file each, since the app ships for both:
//   offivelle-speech  Speak: Apple's on-device speech recognizer. Its Info.plist is linked in:
//                   macOS reads the privacy reasons from it.
//   offivelle-gpu     the device check: how much memory local AI may use on the GPU (Metal).
function swiftTool(source: string, out: string, extra: string[] = []) {
  const parts = ['arm64', 'x86_64'].map((arch) => {
    const part = `${out}-${arch}`;
    execFileSync(
      'swiftc',
      ['-O', '-swift-version', '5', '-target', `${arch}-apple-macos13`, source, '-o', part, ...extra],
      { stdio: 'inherit' },
    );
    return part;
  });
  execFileSync('lipo', ['-create', ...parts, '-output', out], { stdio: 'inherit' });
  for (const part of parts) rmSync(part, { force: true });
}
if (process.platform === 'darwin') {
  mkdirSync(join(stage, 'native'), { recursive: true });
  try {
    swiftTool(join(here, 'native', 'speech.swift'), join(stage, 'native', 'offivelle-speech'), [
      ...['-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist'],
      ...['-Xlinker', join(here, 'native', 'speech-Info.plist')],
    ]);
  } catch (err) {
    console.warn(`speech helper not built (${(err as Error).message}): Speak will be off in this build`);
  }
  try {
    swiftTool(join(here, 'native', 'gpu.swift'), join(stage, 'native', 'offivelle-gpu'));
  } catch (err) {
    console.warn(`GPU helper not built (${(err as Error).message}): the device check will estimate`);
  }
  // offivelle-voice: hears the owner with echo cancelling and speaks in natural voices (FluidAudio:
  // Parakeet, Silero, Smart Turn, Kokoro). Its models run on Apple silicon only, so it is built for
  // arm64 alone; Intel Macs keep offivelle-speech and the Mac's own voices.
  try {
    await ensureFluidAudio();
    const swift = (extra: string[]) =>
      execFileSync(
        'swift',
        ['build', '-c', 'release', '--arch', 'arm64', '--package-path', voicePackage, ...extra],
        {
          stdio: ['ignore', 'pipe', 'inherit'],
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        },
      )
        .toString()
        .trim();
    swift([]);
    copyFileSync(
      join(swift(['--show-bin-path']), 'offivelle-voice'),
      join(stage, 'native', 'offivelle-voice'),
    );
  } catch (err) {
    console.warn(
      `voice helper not built (${(err as Error).message}): conversations use the Mac's own voices`,
    );
  }
}

// The app's own package: just what it runs, and its native modules.
writeFileSync(
  join(stage, 'package.json'),
  `${JSON.stringify(
    {
      name: 'offivelle',
      productName: pkg.productName,
      version: pkg.version,
      description: pkg.description,
      license: pkg.license,
      author: 'Offivelle',
      // (The Ubuntu package cannot be built without a home page for the project.)
      homepage: 'https://offivelle.com',
      main: 'main.cjs',
      dependencies: Object.fromEntries(NATIVE.map((m) => [m, daemonDeps.dependencies[m] ?? 'latest'])),
    },
    null,
    2,
  )}\n`,
);
// (On Windows npm is a .cmd file, which only a shell can start.)
execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], {
  cwd: stage,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
await rebuild({ buildPath: stage, electronVersion, onlyModules: NATIVE, force: true });

console.log(`staged for Electron ${electronVersion} → ${stage}`);
