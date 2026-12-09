/**
 * Builds world/models/catalog.json: every local model the device check can recommend, measured
 * from Ollama's public registry (download size, parameters, memory per token of context,
 * capabilities, license). Families in world/models/seed.json carry reviewed quality; other
 * tool-capable families found on ollama.com are added with an estimated quality.
 *
 *   pnpm models:catalog            build and sign (with ~/.offivelle/runtime/publisher.key if present)
 *   pnpm models:catalog --dry-run  print what would change
 *
 * Runs before each release, and on a schedule once the catalog is hosted, so new models
 * reach every app without an update.
 */
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { modelShape, NeedMoreBytes, readGgufHeader } from '../../apps/daemon/src/gguf.ts';
import { canonical } from '../../apps/daemon/src/library/signing.ts';
import {
  type ModelCatalog,
  ModelCatalog as ModelCatalogSchema,
  type ModelEntry,
} from '../../packages/protocol/src/index.ts';

const root = join(import.meta.dirname, '../..');
const SEED = join(root, 'world/models/seed.json');
const OUT = join(root, 'world/models/catalog.json');
const REGISTRY = 'https://registry.ollama.ai/v2/library';
const SITE = 'https://ollama.com';
const UA = 'Offivelle Bots model catalog (+device check)';
const dry = process.argv.includes('--dry-run');

interface Family {
  name: string;
  maker: string;
  license: string;
  quality: Record<string, number>;
  note?: string;
}
const seed = JSON.parse(readFileSync(SEED, 'utf8')) as {
  families: Record<string, Family>;
  exclude: string[];
};

async function text(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}

/** The tags page: local tags with their size ranges, the max context and the capability badges. */
async function tagsPage(family: string) {
  const html = (await text(`${SITE}/library/${family}/tags`)).replace(/\s+/g, ' ');
  const caps = [
    ...new Set([...html.matchAll(/rounded-md bg-indigo-50[^"]*">([^<]+)</g)].map((m) => m[1]?.trim())),
  ];
  const tags: Array<{ tag: string; maxGb: number; context: number }> = [];
  for (const m of html.matchAll(
    /<span class="group-hover:underline">([^<]+)<\/span>.*?<\/span> • ([^•]+?) • ([^•]+?) context window/g,
  )) {
    const full = m[1] ?? '';
    const tag = full.includes(':') ? (full.split(':')[1] ?? '') : full;
    if (!tag || tag === 'latest') continue;
    // Quantization variants and platform builds of the same model: the plain tag is enough.
    if (/(fp16|bf16|q\d|nvfp4|mxfp|int4|int8|-mlx|cloud)/i.test(tag)) continue;
    if (seed.exclude.some((x) => tag.includes(x))) continue;
    const sizes = [...(m[2] ?? '').matchAll(/([\d.]+)\s*(GB|MB)/g)].map(
      (s) => Number(s[1]) / (s[2] === 'MB' ? 1000 : 1),
    );
    const ctx = /([\d.]+)\s*([KM])/.exec(m[3] ?? '');
    tags.push({
      tag,
      maxGb: Math.max(0, ...sizes),
      context: ctx ? Number(ctx[1]) * (ctx[2] === 'M' ? 1_048_576 : 1024) : 0,
    });
  }
  return { caps: caps as string[], tags };
}

interface Layer {
  mediaType: string;
  digest: string;
  size: number;
}
async function manifest(family: string, tag: string): Promise<Layer[]> {
  const res = await fetch(`${REGISTRY}/${family}/manifests/${tag}`, {
    headers: { accept: 'application/vnd.docker.distribution.manifest.v2+json', 'user-agent': UA },
  });
  if (!res.ok) throw new Error(`${family}:${tag} manifest ${res.status}`);
  return ((await res.json()) as { layers: Layer[] }).layers;
}

async function blobRange(family: string, digest: string, bytes: number): Promise<Buffer> {
  const res = await fetch(`${REGISTRY}/${family}/blobs/${digest}`, {
    headers: { range: `bytes=0-${bytes - 1}`, 'user-agent': UA },
  });
  if (!res.ok) throw new Error(`blob ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function shape(family: string, layer: Layer) {
  for (const mb of [16, 48, 128]) {
    try {
      return modelShape(readGgufHeader(await blobRange(family, layer.digest, mb * 1_048_576)));
    } catch (e) {
      if (!(e instanceof NeedMoreBytes)) throw e;
    }
  }
  throw new Error('GGUF header larger than 128 MB');
}

async function license(family: string, layers: Layer[], fallback: string): Promise<string> {
  const layer = layers.find((l) => l.mediaType.endsWith('.license'));
  if (!layer) return fallback;
  const head = (await blobRange(family, layer.digest, 4096)).toString('utf8');
  if (/Apache License/i.test(head)) return 'Apache-2.0';
  if (/MIT License/i.test(head)) return 'MIT';
  return fallback;
}

/** Without a review: quality from the effective size (bigger and newer is usually better). */
const estimate = (params: number, active: number) =>
  Math.round(Math.min(4, Math.max(1, 0.5 + 0.9 * Math.log2(Math.sqrt(params * active) + 1))) * 10) / 10;

async function discover(): Promise<string[]> {
  const html = await text(`${SITE}/search?c=tools`).catch(() => '');
  return [...new Set([...html.matchAll(/href="\/library\/([\w.-]+)"/g)].map((m) => m[1] as string))];
}

async function build(): Promise<ModelCatalog> {
  const families = new Set([...Object.keys(seed.families), ...(await discover())]);
  const models: ModelEntry[] = [];
  for (const family of families) {
    const reviewed = seed.families[family];
    let page: Awaited<ReturnType<typeof tagsPage>>;
    try {
      page = await tagsPage(family);
    } catch (e) {
      console.warn(`skip ${family}: ${(e as Error).message}`);
      continue;
    }
    if (!page.caps.includes('tools')) continue;
    for (const { tag, maxGb, context } of page.tags) {
      // Reviewed families list exactly the sizes worth recommending.
      if (reviewed && reviewed.quality[tag] === undefined) continue;
      try {
        const layers = await manifest(family, tag);
        const model = layers.find((l) => l.mediaType.endsWith('.model'));
        if (!model) continue;
        const s = await shape(family, model);
        const total = layers.reduce((sum, l) => sum + l.size, 0) / 1e9;
        const vision = page.caps.includes('vision');
        const quality = reviewed ? (reviewed.quality[tag] as number) : estimate(s.params, s.activeParams);
        if (!reviewed && (s.params > 140 || total > 150)) continue;
        models.push({
          id: `${family}:${tag}`,
          name: `${reviewed?.name ?? family} ${tag.toUpperCase()}`,
          maker: reviewed?.maker ?? '',
          license: await license(family, layers, reviewed?.license ?? 'see ollama.com'),
          params: Math.round(s.params * 10) / 10,
          activeParams: Math.round(s.activeParams * 10) / 10,
          sizeGb: Math.round(Math.max(total, maxGb) * 100) / 100,
          kvMibPer1k: Math.round(((s.kvBytesPerToken * 1000) / 1_048_576) * 100) / 100,
          kvFixedMib: Math.round(s.kvFixedBytes / 1_048_576),
          contextMax: context || s.contextLength || 32768,
          capabilities: (['tools', 'thinking', 'vision', 'audio'] as const).filter((c) =>
            c === 'vision' ? vision : page.caps.includes(c),
          ),
          kind: s.kind,
          quality,
          reviewed: !!reviewed,
          ...(reviewed?.note ? { note: reviewed.note } : {}),
        });
        console.log(
          `${family}:${tag}`.padEnd(32),
          `${s.params.toFixed(1)}B (${s.activeParams.toFixed(1)} active)`.padEnd(22),
          `${total.toFixed(2)} GB`.padEnd(10),
          `KV ${((s.kvBytesPerToken * 1000) / 1_048_576).toFixed(1)} MiB/1k + ${Math.round(s.kvFixedBytes / 1_048_576)} MiB`,
          s.kind,
          reviewed ? '' : '(estimated)',
        );
      } catch (e) {
        console.warn(`skip ${family}:${tag}: ${(e as Error).message}`);
      }
    }
  }
  models.sort((a, b) => a.sizeGb - b.sizeGb);
  return ModelCatalogSchema.parse({ version: 1, generated: new Date().toISOString().slice(0, 10), models });
}

function signCatalog(catalog: ModelCatalog): ModelCatalog {
  const keyFile = join(
    process.env.OFFIVELLE_HOME ?? join(homedir(), '.offivelle'),
    'runtime',
    'publisher.key',
  );
  const pem =
    process.env.OFFIVELLE_PUBLISHER_KEY ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8') : '');
  if (!pem) {
    console.warn('No publisher key: the catalog is unsigned (fine inside the app, refused online).');
    return catalog;
  }
  const key = createPrivateKey(pem);
  const raw = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
  const { signature: _old, ...rest } = catalog;
  const value = sign(null, Buffer.from(canonical(rest), 'utf8'), key).toString('base64');
  return { ...rest, signature: { alg: 'ed25519', key: raw, value } };
}

const catalog = signCatalog(await build());
if (catalog.models.length < 10)
  throw new Error(`only ${catalog.models.length} models found — refusing to write`);
if (dry) console.log(`${catalog.models.length} models (dry run, nothing written)`);
else {
  writeFileSync(OUT, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(`wrote ${catalog.models.length} models to world/models/catalog.json`);
}
