import {
  DataTexture,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
} from 'three';

type Weave = 'knit' | 'twill' | 'rib' | 'fleece' | 'quilt' | 'denim' | 'stone';
const REPEAT: Record<Weave, number> = { knit: 5, twill: 3, rib: 4, fleece: 3, quilt: 2, denim: 4, stone: 2 };

/** Small deterministic height fields (128², mipmapped): stitches, threads, channels and grain. */
function height(kind: Weave, x: number, y: number, size: number): number {
  const u = (x / size) * 8;
  const v = (y / size) * 8;
  const row = v % 1;
  const grain = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  const noise = grain - Math.floor(grain);
  switch (kind) {
    case 'knit': {
      const stitch = Math.cos((u + Math.abs(row - 0.5) * 0.8) * Math.PI * 2);
      return 115 + 70 * stitch * Math.sin(row * Math.PI) + 12 * Math.sin(x * 2.4 + y * 3.2);
    }
    case 'twill':
      return 130 + 35 * Math.sin(((x + y) * Math.PI) / 4) + 22 * Math.cos((y * Math.PI) / 2);
    case 'rib':
      return 128 + 80 * Math.cos(u * Math.PI * 2) + 10 * Math.sin(y * 1.7);
    case 'fleece':
      return 120 + 60 * noise + 20 * Math.sin(x * 0.9) * Math.cos(y * 1.1);
    case 'quilt':
      // Soft puffed channels with a stitched seam every row.
      return 60 + 170 * Math.sin(row * Math.PI) ** 0.6 + 8 * noise;
    case 'denim':
      return 128 + 45 * Math.sin(((x * 2 + y) * Math.PI) / 3) + 25 * (noise - 0.5);
    case 'stone':
      return 110 + 90 * noise * noise + 30 * Math.sin(x * 0.31 + Math.cos(y * 0.23) * 3);
  }
}
function weave(kind: Weave) {
  const size = 128;
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      bytes[i] = bytes[i + 1] = bytes[i + 2] = Math.max(0, Math.min(255, height(kind, x, y, size)));
      bytes[i + 3] = 255;
    }
  const texture = new DataTexture(bytes, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(REPEAT[kind], REPEAT[kind]);
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}
/** A light colour map from a height field: fibres read a little lighter on top. */
function tone(source: DataTexture, floor: number) {
  const out = source.clone();
  const bytes = new Uint8Array(source.image.data as Uint8Array);
  for (let i = 0; i < bytes.length; i += 4) {
    const v = floor + ((bytes[i] ?? 0) * (255 - floor)) / 255;
    bytes[i] = bytes[i + 1] = bytes[i + 2] = v;
  }
  out.image = { data: bytes, width: 128, height: 128 };
  out.colorSpace = SRGBColorSpace;
  out.needsUpdate = true;
  return out;
}
export const knit = weave('knit');
export const twill = weave('twill');
const rib = weave('rib');
const fleece = weave('fleece');
const quilt = weave('quilt');
const denim = weave('denim');
const stone = weave('stone');
const knitColor = tone(knit, 170);
const denimColor = tone(denim, 190);
const stoneColor = tone(stone, 150);

/**
 * Surface families. Colour comes from the vertices, so one material per family serves every
 * character: a whole character is a handful of draw calls however many colours it wears.
 */
export type Finish =
  | 'knit'
  | 'rib'
  | 'fleece'
  | 'twill'
  | 'denim'
  | 'quilt'
  | 'skin'
  | 'fur'
  | 'feather'
  | 'stone'
  | 'satin'
  | 'gloss'
  | 'metal'
  | 'ceramic'
  | 'glow';
const make = (options: ConstructorParameters<typeof MeshStandardMaterial>[0]) =>
  new MeshStandardMaterial({ vertexColors: true, ...options });
const FINISHES: Record<Finish, () => MeshStandardMaterial> = {
  knit: () => make({ roughness: 0.91, map: knitColor, bumpMap: knit, bumpScale: 0.006 }),
  rib: () => make({ roughness: 0.9, bumpMap: rib, bumpScale: 0.006 }),
  fleece: () => make({ roughness: 0.97, bumpMap: fleece, bumpScale: 0.006 }),
  twill: () => make({ roughness: 0.88, bumpMap: twill, bumpScale: 0.004 }),
  denim: () => make({ roughness: 0.84, map: denimColor, bumpMap: denim, bumpScale: 0.005 }),
  quilt: () => make({ roughness: 0.66, bumpMap: quilt, bumpScale: 0.016 }),
  skin: () => make({ roughness: 0.6 }),
  fur: () => make({ roughness: 0.95, bumpMap: fleece, bumpScale: 0.003 }),
  feather: () => make({ roughness: 0.8, bumpMap: twill, bumpScale: 0.007 }),
  stone: () => make({ roughness: 0.96, map: stoneColor, bumpMap: stone, bumpScale: 0.02 }),
  satin: () => make({ roughness: 0.48 }),
  gloss: () => make({ roughness: 0.18 }),
  metal: () => make({ roughness: 0.3, metalness: 0.85 }),
  ceramic: () => make({ roughness: 0.24 }),
  // Lamp shades and bulbs: warm light without the cost of a real light source.
  glow: () => make({ roughness: 0.5, emissive: '#ffd49a', emissiveIntensity: 1.3 }),
};
const cache = new Map<Finish, MeshStandardMaterial>();
export function finish(kind: Finish): MeshStandardMaterial {
  let material = cache.get(kind);
  if (!material) {
    material = FINISHES[kind]();
    material.name = `thread-${kind}`;
    cache.set(kind, material);
  }
  return material;
}
