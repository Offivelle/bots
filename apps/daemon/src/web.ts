import { createReadStream, existsSync, readFileSync, type Stats, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.hdr': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/** Text compresses well everywhere; 3D models and the sky only for other devices (phone, LAN). */
const TEXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.md', '.txt', '.wasm']);
const BINARY = new Set(['.glb', '.hdr']);
/** Compressed copies kept in memory (by file, version and encoding), oldest dropped first. */
const CACHE_BYTES = 96 * 1024 * 1024;
const packed = new Map<string, Buffer>();
let packedBytes = 0;

function compressed(file: string, mtime: number, encoding: 'br' | 'gzip'): Buffer {
  const key = `${file}:${mtime}:${encoding}`;
  const hit = packed.get(key);
  if (hit) {
    // Most recently used goes to the end.
    packed.delete(key);
    packed.set(key, hit);
    return hit;
  }
  const raw = readFileSync(file);
  const out =
    encoding === 'br'
      ? brotliCompressSync(raw, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: raw.length > 4_000_000 ? 4 : 6,
            [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        })
      : gzipSync(raw, { level: 6 });
  packed.set(key, out);
  packedBytes += out.length;
  for (const [k, v] of packed) {
    if (packedBytes <= CACHE_BYTES) break;
    packed.delete(k);
    packedBytes -= v.length;
  }
  return out;
}

const loopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/**
 * Serves the built world (apps/web/dist) from the daemon — `pnpm start` runs one process.
 * - Hashed bundles (and URLs that carry a version, `?v=`) are cached for good; everything else
 *   is revalidated by its ETag, so an unchanged model costs a 304, not a download.
 * - Text is compressed (Brotli, else gzip); 3D models too when another device asks.
 * - Unknown paths get the app (it routes in the browser).
 */
export function serveWeb(app: FastifyInstance, dist: string): void {
  const root = normalize(dist);
  const index = join(root, 'index.html');
  if (!existsSync(index))
    throw new Error(`no built web app at ${dist} — run \`pnpm --filter @offivelle/web build\``);

  app.get('/*', async (req, reply) => {
    const [path = '/', query = ''] = req.url.split('?');
    const url = decodeURIComponent(path.replace(/^\/+/, ''));
    const wanted = normalize(join(root, url));
    let file = wanted.startsWith(root + sep) || wanted === root ? wanted : index;
    let stat: Stats;
    try {
      stat = statSync(file);
      if (!stat.isFile()) {
        file = index;
        stat = statSync(index);
      }
    } catch {
      // Missing files under /assets are real 404s; anything else is a page of the app.
      if (url.startsWith('assets/')) return reply.code(404).send({ error: 'not found' });
      file = index;
      stat = statSync(index);
    }
    const ext = extname(file).toLowerCase();
    // (Either slash: on Windows the file's path is written with backslashes.)
    const immutable =
      /[\\/]assets[\\/][^\\/]+-[\w-]{6,}\.(js|css)$/.test(file) || (file !== index && /(^|&)v=/.test(query));
    const etag = `W/"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
    reply
      .type(TYPES[ext] ?? 'application/octet-stream')
      .header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
      .header('etag', etag)
      .header('vary', 'accept-encoding');
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    const accepts = String(req.headers['accept-encoding'] ?? '');
    const encoding = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : null;
    const worth = TEXT.has(ext) ? stat.size > 1024 : BINARY.has(ext) && !loopback(req.ip);
    if (encoding && worth) {
      return reply.header('content-encoding', encoding).send(compressed(file, stat.mtimeMs, encoding));
    }
    return reply.header('content-length', stat.size).send(createReadStream(file));
  });
}

/**
 * A second listener on the web port that hands every request (and WebSocket upgrade) to the
 * same daemon app — so the world is at the familiar http://localhost:7431 in production too.
 */
export function listenWeb(app: FastifyInstance, port: number, host: string): Promise<Server> {
  const server = createServer((req, res) => app.routing(req, res));
  server.on('upgrade', (req, socket, head) => app.server.emit('upgrade', req, socket, head));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}
