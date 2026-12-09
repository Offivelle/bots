/**
 * The world files the website's live office downloads (apps/site/dist/assets), made from the app's
 * own (apps/web/public/assets). Only what the home page shows, and lighter where nobody can tell:
 *   world/   the office's rooms and furniture as they are; its decorations (loaded last)
 *   hdri/    the city sky at a quarter of the size: the office is seen from above, so the sky
 *            only lights it and is never seen
 *   avatars/ only the sample company's people, with smaller textures and simpler bodies (they are
 *            a few dozen pixels tall on the page); made once, then kept in node_modules/.cache
 *   licenses/ the people's MIT license, as with the app
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

const REPO = join(import.meta.dirname, '../..');
const ASSETS = join(REPO, 'apps/web/public/assets');
const CACHE = join(REPO, 'node_modules/.cache/offivelle-site');
const GLTF = join(REPO, 'node_modules/.bin/gltf-transform');
const DAY = join(REPO, 'apps/web/src/demo/day.json');

/** The website's sky (src/site/office.tsx reads it from here). */
export const SITE_SKY = 'hdri/canary_wharf_site.hdr';
const SKY_FROM = 'hdri/canary_wharf_1k.hdr';
const SKY_WIDTH = 256;

/** How the people are made lighter (part of the cache key: change it and they are made again). */
const PEOPLE_OPTIONS = [
  '--compress',
  'false',
  '--texture-compress',
  'webp',
  '--texture-size',
  '256',
  '--simplify',
  'true',
  '--simplify-ratio',
  '0.5',
  '--simplify-error',
  '0.0008',
  '--join',
  'false',
  '--palette',
  'false',
  '--flatten',
  'false',
];

interface DayFile {
  events: Array<{ kind: string; agentId: string; data?: { appearance?: string } }>;
}

/** Who is in the sample day and which person each one looks like ("ceo" → "Business_Female_02"). */
export function sampleCast(): Map<string, string> {
  const day = JSON.parse(readFileSync(DAY, 'utf8')) as DayFile;
  const cast = new Map<string, string>();
  for (const ev of day.events) {
    if (ev.kind !== 'agent.registered' && ev.kind !== 'agent.updated') continue;
    if (ev.agentId === 'system') continue;
    const look = ev.data?.appearance;
    if (look) cast.set(ev.agentId, look);
    else if (!cast.has(ev.agentId)) cast.set(ev.agentId, '');
  }
  return cast;
}

/* ── The sky: a smaller Radiance (.hdr) picture ─────────────────────── */

/** Reads a Radiance RGBE file (flat or run-length encoded scanlines) into floats. */
function readHdr(buf: Buffer): { width: number; height: number; rgb: Float32Array } {
  let pos = 0;
  const line = () => {
    const end = buf.indexOf(0x0a, pos);
    const text = buf.toString('latin1', pos, end);
    pos = end + 1;
    return text;
  };
  if (!line().startsWith('#?')) throw new Error('not a Radiance HDR file');
  while (line().trim() !== '') {
    // header lines (FORMAT=32-bit_rle_rgbe, EXPOSURE…)
  }
  const size = /-Y (\d+) \+X (\d+)/.exec(line());
  if (!size) throw new Error('unsupported HDR orientation');
  const height = Number(size[1]);
  const width = Number(size[2]);
  const rgbe = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = rgbe.subarray(y * width * 4, (y + 1) * width * 4);
    if (buf[pos] === 2 && buf[pos + 1] === 2 && ((buf[pos + 2] ?? 0) & 0x80) === 0) {
      pos += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          let count = buf[pos++] ?? 0;
          if (count > 128) {
            count -= 128;
            const value = buf[pos++] ?? 0;
            for (let k = 0; k < count; k++) row[x++ * 4 + c] = value;
          } else {
            for (let k = 0; k < count; k++) row[x++ * 4 + c] = buf[pos++] ?? 0;
          }
        }
      }
    } else {
      row.set(buf.subarray(pos, pos + width * 4));
      pos += width * 4;
    }
  }
  const rgb = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const e = rgbe[i * 4 + 3] ?? 0;
    const f = e === 0 ? 0 : 2 ** (e - 136);
    rgb[i * 3] = (rgbe[i * 4] ?? 0) * f;
    rgb[i * 3 + 1] = (rgbe[i * 4 + 1] ?? 0) * f;
    rgb[i * 3 + 2] = (rgbe[i * 4 + 2] ?? 0) * f;
  }
  return { width, height, rgb };
}

/** Writes floats as a flat (not run-length encoded) Radiance file: three.js reads both. */
function writeHdr(width: number, height: number, rgb: Float32Array): Buffer {
  const head = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, 'latin1');
  const body = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const r = rgb[i * 3] ?? 0;
    const g = rgb[i * 3 + 1] ?? 0;
    const b = rgb[i * 3 + 2] ?? 0;
    const max = Math.max(r, g, b);
    if (max < 1e-32) continue;
    const e = Math.ceil(Math.log2(max));
    const f = 256 / 2 ** e;
    body[i * 4] = Math.min(255, Math.floor(r * f));
    body[i * 4 + 1] = Math.min(255, Math.floor(g * f));
    body[i * 4 + 2] = Math.min(255, Math.floor(b * f));
    body[i * 4 + 3] = e + 128;
  }
  return Buffer.concat([head, body]);
}

function smallSky(from: string, to: string, width: number): void {
  const src = readHdr(readFileSync(from));
  const height = Math.round((src.height * width) / src.width);
  const fx = src.width / width;
  const fy = src.height / height;
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let sy = Math.floor(y * fy); sy < Math.floor((y + 1) * fy); sy++) {
        for (let sx = Math.floor(x * fx); sx < Math.floor((x + 1) * fx); sx++) {
          const i = (sy * src.width + sx) * 3;
          r += src.rgb[i] ?? 0;
          g += src.rgb[i + 1] ?? 0;
          b += src.rgb[i + 2] ?? 0;
          n++;
        }
      }
      const o = (y * width + x) * 3;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
    }
  }
  writeFileSync(to, writeHdr(width, height, out));
}

/* ── People ─────────────────────────────────────────────────────────── */

/**
 * Drops animation tracks that never move a bone from where it already stands (most of the hands,
 * feet and face in every clip): the people move exactly the same, and the file is smaller.
 */
async function trimTracks(from: string, to: string): Promise<void> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(from);
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  for (const animation of doc.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) {
      const sampler = channel.getSampler();
      const node = channel.getTargetNode();
      const path = channel.getTargetPath();
      const output = sampler?.getOutput();
      if (!sampler || !node || !output) continue;
      const rest =
        path === 'translation'
          ? node.getTranslation()
          : path === 'rotation'
            ? node.getRotation()
            : path === 'scale'
              ? node.getScale()
              : null;
      if (!rest) continue;
      const tolerance = path === 'translation' ? 1e-3 : 1e-4;
      const value: number[] = [];
      let still = true;
      for (let i = 0; i < output.getCount() && still; i++) {
        output.getElement(i, value);
        let same = 0;
        let flipped = 0; // q and -q are the same rotation
        rest.forEach((r, k) => {
          same = Math.max(same, Math.abs((value[k] ?? 0) - r));
          flipped = Math.max(flipped, Math.abs(-(value[k] ?? 0) - r));
        });
        if (Math.min(same, path === 'rotation' ? flipped : same) > tolerance) still = false;
      }
      if (still) {
        channel.dispose();
        sampler.dispose();
      }
    }
  }
  await doc.transform(prune());
  await io.write(to, doc);
}

async function lightPerson(id: string, to: string): Promise<void> {
  // From the original export when it is here: its textures can be made smaller. The shipped
  // model's are already compressed (KTX2) and would be kept at their full size.
  const original = join(REPO, 'assets-src/build/avatars', `${id}.glb`);
  const from = existsSync(original) ? original : join(ASSETS, 'avatars', `${id}.glb`);
  const key = createHash('sha256')
    .update(readFileSync(from))
    .update(`${PEOPLE_OPTIONS.join(' ')} +trim +meshopt`)
    .digest('hex')
    .slice(0, 16);
  const cached = join(CACHE, `${id}-${key}.glb`);
  if (!existsSync(cached)) {
    mkdirSync(CACHE, { recursive: true });
    console.log(`  · making a lighter ${id} (once)`);
    // Smaller textures and a simpler body, then the still tracks out, then compressed (meshopt).
    const a = join(CACHE, `${id}.a.glb`);
    const b = join(CACHE, `${id}.b.glb`);
    const quiet = { stdio: ['ignore', 'ignore', 'inherit'] as ('ignore' | 'inherit')[] };
    execFileSync(GLTF, ['optimize', from, a, ...PEOPLE_OPTIONS], quiet);
    await trimTracks(a, b);
    execFileSync(GLTF, ['meshopt', b, cached], quiet);
    rmSync(a);
    rmSync(b);
  }
  copyFileSync(cached, to);
}

/** Copies (and lightens) the office's files into `<out>/assets`; returns their total size in bytes. */
export async function officeAssets(out: string): Promise<{ bytes: number; people: Map<string, string> }> {
  const dest = join(out, 'assets');
  let bytes = 0;
  const put = async (rel: string, make: (to: string) => void | Promise<void>) => {
    const to = join(dest, rel);
    mkdirSync(join(to, '..'), { recursive: true });
    await make(to);
    bytes += readFileSync(to).byteLength;
  };
  for (const name of ['shell.glb', 'furniture.glb', 'decor.glb'])
    await put(`world/${name}`, (to) => copyFileSync(join(ASSETS, 'world', name), to));
  // The decoder for the models' compressed textures (world/gltf.ts loads it from here).
  for (const name of ['basis_transcoder.js', 'basis_transcoder.wasm'])
    await put(`basis/${name}`, (to) => copyFileSync(join(ASSETS, 'basis', name), to));
  await put(SITE_SKY, (to) => smallSky(join(ASSETS, SKY_FROM), to, SKY_WIDTH));

  const cast = sampleCast();
  const looks = new Set([...cast.values()].filter(Boolean));
  const index = JSON.parse(readFileSync(join(ASSETS, 'avatars/index.json'), 'utf8')) as Array<{
    id: string;
  }>;
  // Someone without a chosen look gets a stable pick from the list (world/people.ts): keep one.
  if ([...cast.values()].some((look) => !look) && index[0]) looks.add(index[0].id);
  await put('avatars/index.json', (to) =>
    writeFileSync(to, `${JSON.stringify(index.filter((p) => looks.has(p.id)))}\n`),
  );
  for (const id of looks) {
    await put(`avatars/${id}.glb`, (to) => lightPerson(id, to));
    await put(`avatars/${id}.meta.json`, (to) =>
      copyFileSync(join(ASSETS, 'avatars', `${id}.meta.json`), to),
    );
  }
  await put('licenses/Microsoft-Rocketbox-LICENSE.md', (to) =>
    copyFileSync(join(ASSETS, 'licenses/Microsoft-Rocketbox-LICENSE.md'), to),
  );
  return { bytes, people: cast };
}
