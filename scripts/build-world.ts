/**
 * Builds the realistic building from the floor plan:
 *   1. headless Blender  → assets-src/build/world/{shell,furniture}.glb (not shipped)
 *   2. split furniture   → furniture (desks, chairs…) + decor (books, plants…; loaded later)
 *   3. pack-glb          → apps/web/public/assets/world/{shell,furniture,decor}.glb (meshopt + KTX2 textures)
 *   4. builds the people (scripts/build-avatars.ts)
 *   5. copies the HDRI   → apps/web/public/assets/hdri/
 *
 *   pnpm world:build [--no-people] [--no-blender]   (--no-blender: reuse the last Blender export)
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';
import { packGlb } from './pack-glb.ts';
import { splitDecor } from './split-decor.ts';

const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
const OUT = join(REPO_ROOT, 'apps/web/public/assets');
const RAW = join(REPO_ROOT, 'assets-src/build/world');
const CACHE = join(REPO_ROOT, 'assets-src/cache');
const mb = (p: string) => `${(statSync(p).size / 1e6).toFixed(2)} MB`;

if (!existsSync(join(CACHE, 'textures'))) {
  console.error('Asset cache is empty — run `pnpm assets:fetch` first.');
  process.exit(1);
}

if (!process.argv.includes('--no-blender')) {
  console.log('· Blender: building shell + furniture');
  const log = execFileSync(
    BLENDER,
    [
      '-b',
      '--factory-startup',
      '-P',
      join(REPO_ROOT, 'scripts/blender/build_world.py'),
      '--',
      '--out',
      'assets-src/build/world',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const summary = log.split('\n').find((l) => l.startsWith('BUILD'));
  if (!summary) {
    console.error(log.slice(-4000));
    throw new Error('Blender build failed');
  }
  console.log(`  ${summary}`);
}

console.log('· Splitting furniture and decorations');
await splitDecor(join(RAW, 'furniture.glb'), join(RAW, 'furniture-only.glb'), join(RAW, 'decor.glb'));

for (const name of ['shell', 'furniture', 'decor']) {
  const input = join(RAW, name === 'furniture' ? 'furniture-only.glb' : `${name}.glb`);
  const output = join(OUT, 'world', `${name}.glb`);
  // Node names are kept (the web app finds floors, walls and glass by name), and UVs on
  // texture-less meshes too: the screens get a live canvas image in the browser.
  packGlb(input, output, name as 'shell' | 'furniture' | 'decor', ['--prune-attributes', 'false']);
  console.log(`· ${name}.glb  ${mb(input)} → ${mb(output)}`);
}

// People: Rocketbox avatars (MIT) — their own script, so they can be rebuilt on their own.
if (!process.argv.includes('--no-people')) {
  execFileSync(join(REPO_ROOT, 'node_modules/.bin/tsx'), [join(REPO_ROOT, 'scripts/build-avatars.ts')], {
    stdio: 'inherit',
  });
}

mkdirSync(join(OUT, 'hdri'), { recursive: true });
for (const file of readdirSync(join(CACHE, 'hdri'))) {
  copyFileSync(join(CACHE, 'hdri', file), join(OUT, 'hdri', file));
  console.log(`· hdri/${file}  ${mb(join(OUT, 'hdri', file))}`);
}
