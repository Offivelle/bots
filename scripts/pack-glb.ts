/**
 * The last step for every 3D model the app ships: geometry packed (meshopt), textures stored as
 * KTX2, the format graphics chips read directly.
 *
 * Why KTX2: a WebP or PNG is small on disk but is unpacked to full RGBA in graphics memory
 * (5.6 MB for one 1024² texture with its mipmaps) and kept a second time as a decoded picture by
 * the browser. KTX2 stays compressed on the chip (1.4 MB for the same texture) and needs no
 * decoded copy. With ~140 textures in the office that is most of a gigabyte.
 *
 * Colour maps use ETC1S (very small files); maps that are numbers rather than pictures (normals,
 * roughness, occlusion) use UASTC, which keeps their precision. Sizes are set per kind of model:
 * a book on a shelf doesn't need what a wall does.
 *
 * Needs KTX-Software's `toktx` on the PATH (https://github.com/KhronosGroup/KTX-Software). It is
 * a build-time tool only: the models it makes are committed, and the app reads them with three's
 * KTX2Loader.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

const GLTF_TRANSFORM = join(REPO_ROOT, 'node_modules/.bin/gltf-transform');

export type ModelKind = 'shell' | 'furniture' | 'decor' | 'person';

/** The largest side, in pixels, of colour maps and of the other maps, per kind of model. */
export const TEXTURE_SIZES: Record<ModelKind, { colour: number; data: number }> = {
  // Walls and floors fill the screen in a room view; their relief is gentle.
  shell: { colour: 1024, data: 512 },
  furniture: { colour: 1024, data: 512 },
  // Books, plants, clocks: small on screen even up close.
  decor: { colour: 512, data: 256 },
  // Faces are looked at; skin and cloth relief are subtle.
  person: { colour: 1024, data: 512 },
};

const COLOUR_SLOTS = '{baseColorTexture,emissiveTexture,sheenColorTexture}';
const DATA_SLOTS =
  '{normalTexture,occlusionTexture,metallicRoughnessTexture,sheenRoughnessTexture,clearcoat*Texture,specular*Texture,transmissionTexture,thicknessTexture}';

export function hasToktx(): boolean {
  try {
    execFileSync('toktx', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * `input` (a raw export with PNG or JPEG textures) → `output`, ready to ship.
 * `keepNames` keeps every node and material as it is (the office finds floors, walls and glass
 * by name).
 */
export function packGlb(input: string, output: string, kind: ModelKind, extra: string[] = []): void {
  if (!hasToktx()) {
    throw new Error(
      'toktx (KTX-Software) is not installed: get it from https://github.com/KhronosGroup/KTX-Software/releases',
    );
  }
  const work = mkdtempSync(join(tmpdir(), 'mw-pack-'));
  const run = (args: string[]) =>
    execFileSync(GLTF_TRANSFORM, args, { stdio: ['ignore', 'ignore', 'inherit'] });
  const sizes = TEXTURE_SIZES[kind];
  try {
    const data = join(work, 'data.glb');
    const textured = join(work, 'textured.glb');
    // 1. Maps that are numbers: precise. Compressed once, from the original export.
    run([
      'uastc',
      input,
      data,
      '--slots',
      DATA_SLOTS,
      '--level',
      '2',
      '--rdo',
      '--zstd',
      '18',
      '--resize',
      String(sizes.data),
    ]);
    // 2. Colour: small.
    run([
      'etc1s',
      data,
      textured,
      '--slots',
      COLOUR_SLOTS,
      '--quality',
      '200',
      '--resize',
      String(sizes.colour),
    ]);
    // 3. Geometry, last: a later step that rewrites the file would write it uncompressed again.
    run([
      'optimize',
      textured,
      output,
      '--compress',
      'meshopt',
      '--texture-compress',
      'false',
      '--join',
      'false',
      '--simplify',
      'false',
      '--palette',
      'false',
      '--flatten',
      'false',
      ...extra,
    ]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export const megabytes = (path: string) => `${(statSync(path).size / 1e6).toFixed(2)} MB`;

// `tsx scripts/pack-glb.ts <in.glb> <out.glb> <shell|furniture|decor|person>`: one model by hand.
if (import.meta.url === `file://${process.argv[1]}`) {
  const [input, output, kind] = process.argv.slice(2);
  if (!input || !output || !kind || !(kind in TEXTURE_SIZES)) {
    console.error('usage: tsx scripts/pack-glb.ts <in.glb> <out.glb> <shell|furniture|decor|person>');
    process.exit(1);
  }
  packGlb(input, output, kind as ModelKind);
  console.log(`${megabytes(input)} → ${megabytes(output)}`);
}
