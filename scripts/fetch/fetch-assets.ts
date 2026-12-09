/**
 * Downloads every third-party asset listed in assets-src/assets.manifest.json into
 * assets-src/cache/ (gitignored) and pins each file's sha256 in assets-src/assets.lock.json.
 *
 *   pnpm assets:fetch            download what is missing, verify what exists
 *   pnpm assets:fetch --verify   verify only (fails on missing or changed files)
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { REPO_ROOT } from '../../packages/runtime/src/index.ts';

const SRC = join(REPO_ROOT, 'assets-src');
const CACHE = join(SRC, 'cache');
const LOCK = join(SRC, 'assets.lock.json');
const verifyOnly = process.argv.includes('--verify');

interface Manifest {
  textures: { license: string; resolution: string; items: Array<{ id: string }> };
  hdris: { license: string; resolution: string; items: Array<{ id: string }> };
  models: { license: string; resolution: string; items: Array<{ id: string }> };
  rocketbox: { license: string; base: string; avatars: string[]; animations: string[] };
}
interface LockEntry {
  path: string;
  sha256: string;
  bytes: number;
  url: string;
  license: string;
}

const manifest = JSON.parse(readFileSync(join(SRC, 'assets.manifest.json'), 'utf8')) as Manifest;
const lock = new Map<string, LockEntry>(
  existsSync(LOCK) ? (JSON.parse(readFileSync(LOCK, 'utf8')) as LockEntry[]).map((e) => [e.path, e]) : [],
);

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
const ua = { 'user-agent': 'Offivelle asset fetcher (+https://github.com/Offivelle/bots)' };

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: ua });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return (await res.json()) as T;
}

/** Download `url` to cache-relative `path` unless it is already there with the pinned hash. */
async function fetchFile(url: string, path: string, license: string): Promise<'cached' | 'downloaded'> {
  const abs = join(CACHE, path);
  const pinned = lock.get(path);
  if (existsSync(abs)) {
    const hash = sha256(readFileSync(abs));
    if (!pinned || pinned.sha256 === hash) {
      lock.set(path, { path, sha256: hash, bytes: statSync(abs).size, url, license });
      return 'cached';
    }
    if (verifyOnly) throw new Error(`checksum mismatch: ${path}`);
  } else if (verifyOnly) {
    throw new Error(`missing: ${path}`);
  }
  const res = await fetch(url, { headers: ua, redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = sha256(buf);
  if (pinned && pinned.sha256 !== hash)
    throw new Error(`upstream changed: ${path} (pinned ${pinned.sha256.slice(0, 12)})`);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, buf);
  lock.set(path, { path, sha256: hash, bytes: buf.length, url, license });
  return 'downloaded';
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
    }),
  );
}

interface Job {
  url: string;
  path: string;
  license: string;
  after?: () => void;
}
const jobs: Job[] = [];

// ambientCG materials: one zip per material, extracted next to it.
const { textures } = manifest;
for (const { id } of textures.items) {
  const file = `${id}_${textures.resolution}.zip`;
  const path = `textures/${id}/${file}`;
  jobs.push({
    url: `https://ambientcg.com/get?file=${file}`,
    path,
    license: textures.license,
    after: () => {
      const dir = join(CACHE, 'textures', id);
      if (!readdirSync(dir).some((f) => f.endsWith('.jpg'))) {
        execFileSync('unzip', ['-o', '-q', join(CACHE, path), '-d', dir]);
      }
    },
  });
}

// Poly Haven HDRIs and models: resolve real file URLs through the public API.
const { hdris, models, rocketbox } = manifest;
for (const { id } of hdris.items) {
  const files = await getJson<{ hdri: Record<string, { hdr: { url: string } }> }>(
    `https://api.polyhaven.com/files/${id}`,
  );
  const hdr = files.hdri[hdris.resolution]?.hdr;
  if (!hdr) throw new Error(`no ${hdris.resolution} HDR for ${id}`);
  jobs.push({ url: hdr.url, path: `hdri/${id}_${hdris.resolution}.hdr`, license: hdris.license });
}
for (const { id } of models.items) {
  const files = await getJson<{
    gltf: Record<string, { gltf: { url: string; include: Record<string, { url: string }> } }>;
  }>(`https://api.polyhaven.com/files/${id}`);
  const g = files.gltf[models.resolution]?.gltf;
  if (!g) throw new Error(`no ${models.resolution} glTF for ${id}`);
  const base = `models/${id}`;
  jobs.push({ url: g.url, path: `${base}/${id}.gltf`, license: models.license });
  for (const [rel, inc] of Object.entries(g.include)) {
    jobs.push({ url: inc.url, path: `${base}/${rel}`, license: models.license });
  }
}

// Rocketbox: avatar FBX + its textures, and individual animation clips.
for (const avatar of rocketbox.avatars) {
  const name = avatar.split('/').at(-1) as string;
  const list = await getJson<Array<{ name: string; download_url: string }>>(
    `https://api.github.com/repos/microsoft/Microsoft-Rocketbox/contents/Assets/${avatar}/Textures`,
  );
  jobs.push({
    url: `${rocketbox.base}/${avatar}/Export/${name}.fbx`,
    path: `rocketbox/avatars/${name}/${name}.fbx`,
    license: rocketbox.license,
  });
  for (const tex of list) {
    jobs.push({
      url: tex.download_url,
      path: `rocketbox/avatars/${name}/Textures/${tex.name}`,
      license: rocketbox.license,
    });
  }
}
for (const anim of rocketbox.animations) {
  jobs.push({
    url: `${rocketbox.base}/${anim}`,
    path: `rocketbox/animations/${anim.split('/').at(-1)}`,
    license: rocketbox.license,
  });
}

let downloaded = 0;
let bytes = 0;
await pool(jobs, 4, async (job) => {
  const result = await fetchFile(job.url, job.path, job.license);
  if (result === 'downloaded') {
    downloaded += 1;
    bytes += lock.get(job.path)?.bytes ?? 0;
    console.log(`↓ ${job.path}`);
  }
  job.after?.();
});

const entries = [...lock.values()].sort((a, b) => a.path.localeCompare(b.path));
writeFileSync(LOCK, `${JSON.stringify(entries, null, 2)}\n`);
const total = entries.reduce((n, e) => n + e.bytes, 0);
console.log(
  `${jobs.length} files · ${downloaded} downloaded (${(bytes / 1e6).toFixed(1)} MB) · cache ${(total / 1e6).toFixed(1)} MB · lock ${relative(REPO_ROOT, LOCK)}`,
);
