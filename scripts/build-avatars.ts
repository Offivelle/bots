/**
 * Builds the people: every Rocketbox avatar in the asset manifest →
 *   headless Blender  → assets-src/build/avatars/<id>.{glb,meta.json,png} (not shipped)
 *   gltf-transform    → apps/web/public/assets/avatars/<id>.glb (meshopt + WebP, 1K textures)
 *   index.json        → the list the world and the appearance picker read
 *
 *   pnpm avatars:build                 # all
 *   pnpm avatars:build Business_Male_03 # just some (and the looks derived from it)
 *   pnpm avatars:build --compress-only  # re-compress the last Blender exports (no Blender)
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';
import { packGlb } from './pack-glb.ts';

const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
const OUT = join(REPO_ROOT, 'apps/web/public/assets/avatars');
const RAW = join(REPO_ROOT, 'assets-src/build/avatars');
const CACHE = join(REPO_ROOT, 'assets-src/cache/rocketbox/avatars');
const mb = (p: string) => `${(statSync(p).size / 1e6).toFixed(2)} MB`;

const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'assets-src/assets.manifest.json'), 'utf8')) as {
  rocketbox: { avatars: string[] };
};
const all = manifest.rocketbox.avatars.map((a) => a.split('/').at(-1) as string);

/**
 * Derived looks: a manifest avatar reshaped by its own Blender script — still Rocketbox (MIT),
 * named <ManifestAvatar>_<Variant>. Built along with their base, or on their own by id.
 */
const VARIANTS = [
  {
    id: 'Business_Male_04_Strong',
    from: 'Business_Male_04',
    script: 'derive_avatar.py',
    args: ['--variant', 'Strong', '--muscle', '1'],
  },
  {
    id: 'Business_Male_06_Founder',
    from: 'Business_Male_06',
    script: 'derive_avatar.py',
    args: ['--variant', 'Founder', '--style', 'founder', '--muscle', '0.35'],
  },
  {
    id: 'Business_Male_01_Statesman',
    from: 'Business_Male_01',
    script: 'derive_avatar.py',
    args: ['--variant', 'Statesman', '--style', 'statesman', '--muscle', '0.45'],
  },
  {
    id: 'Business_Male_05_Diplomat',
    from: 'Business_Male_05',
    script: 'derive_avatar.py',
    args: ['--variant', 'Diplomat', '--style', 'diplomat'],
  },
  // The owner's fun "inspired-by" looks: a vibe (clothes, hair, build), not anyone's likeness.
  {
    id: 'Business_Male_06_MarsGuy',
    from: 'Business_Male_06',
    script: 'derive_avatar.py',
    args: ['--variant', 'MarsGuy', '--style', 'founder', '--muscle', '0.6'],
    label: 'Mars Guy',
  },
  {
    id: 'Business_Male_01_BigBoss',
    from: 'Business_Male_01',
    script: 'derive_avatar.py',
    args: ['--variant', 'BigBoss', '--style', 'statesman,tan', '--muscle', '0.45', '--belly', '1'],
    label: 'Big Boss',
  },
  {
    id: 'Business_Male_05_MrCool',
    from: 'Business_Male_05',
    script: 'derive_avatar.py',
    args: ['--variant', 'MrCool', '--style', 'diplomat,clean_shaven,grey_hair', '--muscle', '-0.1'],
    label: 'Mr. Cool',
  },
];

const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const compressOnly = flags.includes('--compress-only');
const unknown = only.filter((id) => !all.includes(id) && !VARIANTS.some((v) => v.id === id));
if (unknown.length) throw new Error(`Unknown avatar: ${unknown.join(', ')}`);
const jobs = [
  ...all
    .filter((a) => !only.length || only.includes(a))
    .map((a) => ({ id: a, from: a, script: 'build_avatar.py', args: [] as string[] })),
  ...VARIANTS.filter((v) => !only.length || only.includes(v.id) || only.includes(v.from)),
];
mkdirSync(RAW, { recursive: true });
mkdirSync(OUT, { recursive: true });

for (const { id: avatar, from, script, args } of jobs) {
  if (compressOnly) {
    if (!existsSync(join(RAW, `${avatar}.glb`))) {
      console.error(`· ${avatar}: no Blender export yet — run without --compress-only`);
      continue;
    }
  } else if (!existsSync(join(CACHE, from, `${from}.fbx`))) {
    console.error(`· ${avatar}: not downloaded — run \`pnpm assets:fetch\` first`);
    continue;
  }
  if (!compressOnly) blender(avatar, from, script, args);
  const raw = join(RAW, `${avatar}.glb`);
  const glb = join(OUT, `${avatar}.glb`);
  packGlb(raw, glb, 'person');
  copyFileSync(join(RAW, `${avatar}.meta.json`), join(OUT, `${avatar}.meta.json`));
  if (existsSync(join(RAW, `${avatar}.png`)))
    copyFileSync(join(RAW, `${avatar}.png`), join(OUT, `${avatar}.png`));
  console.log(`  avatars/${avatar}.glb  ${mb(raw)} → ${mb(glb)}`);
}

function blender(avatar: string, from: string, script: string, args: string[]) {
  console.log(`· Blender: ${avatar}`);
  const out = execFileSync(
    BLENDER,
    [
      '-b',
      '--factory-startup',
      '-P',
      join(REPO_ROOT, 'scripts/blender', script),
      '--',
      '--avatar',
      from,
      '--out',
      'assets-src/build/avatars',
      ...args,
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const line = out
    .split('\n')
    .filter((l) => /^(AVATAR|VARIANT) ok/.test(l))
    .at(-1);
  if (!line) {
    console.error(out.slice(-4000));
    throw new Error(`avatar build failed: ${avatar}`);
  }
  console.log(`  ${line}`);
}

// The list of people the world can use (built ones only; each derived look after its base).
const index = all
  .flatMap((a) => [a, ...VARIANTS.filter((v) => v.from === a).map((v) => v.id)])
  .filter((a) => existsSync(join(OUT, `${a}.glb`)) && existsSync(join(OUT, `${a}.meta.json`)))
  .map((id) => {
    const meta = JSON.parse(readFileSync(join(OUT, `${id}.meta.json`), 'utf8')) as {
      gender?: string;
      height?: number;
      base?: string;
      variant?: string;
    };
    const base = meta.base ?? id;
    const gender = meta.gender ?? (id.includes('Female') ? 'female' : 'male');
    return {
      id,
      label:
        VARIANTS.find((v) => v.id === id)?.label ??
        `${base.startsWith('Business') ? 'Tailored' : 'Everyday'} ${gender === 'female' ? 'F' : 'M'}${base.split('_').at(-1)}${meta.variant ? ` ${meta.variant}` : ''}`,
      collection: base.startsWith('Business') ? 'tailored' : 'everyday',
      ...(meta.variant ? { variant: meta.variant } : {}),
      gender,
      height: meta.height,
      portrait: existsSync(join(OUT, `${id}.png`)) ? `${id}.png` : null,
    };
  });
writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
console.log(`· avatars/index.json  ${index.length} people`);
