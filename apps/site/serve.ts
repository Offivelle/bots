/**
 * Serves the built site (apps/site/dist) on this computer, roughly as Cloudflare does: text is
 * compressed, the 3D files are not, `/download` finds download.html. For trying the site and for
 * its still pictures (capture.ts):
 *   pnpm site:build && pnpm site:preview        → http://localhost:7651
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { constants, createBrotliCompress } from 'node:zlib';

const DIST = join(import.meta.dirname, 'dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
};
/** What Cloudflare compresses (text); pictures, video and 3D files go as they are. */
const COMPRESS = /^(text\/|application\/json|image\/svg)/;

function find(url: string): { file: string; status: number } {
  const path = normalize(decodeURIComponent(url.split('?')[0] ?? '/')).replace(/^(\.\.[/\\])+/, '');
  const tries = [path, `${path}.html`, join(path, 'index.html')];
  for (const t of tries) {
    const file = join(DIST, t);
    if (file.startsWith(DIST) && existsSync(file) && statSync(file).isFile()) return { file, status: 200 };
  }
  return { file: join(DIST, '404.html'), status: 404 };
}

export function serve(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    const { file, status } = find(req.url ?? '/');
    const type = TYPES[extname(file)] ?? (extname(file) ? 'application/octet-stream' : 'text/plain');
    const brotli = COMPRESS.test(type) && /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''));
    res.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-cache',
      ...(brotli ? { 'content-encoding': 'br' } : { 'content-length': String(statSync(file).size) }),
    });
    const stream = createReadStream(file);
    // Quick compression: close to what Cloudflare sends, without the wait.
    if (brotli)
      stream.pipe(createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })).pipe(res);
    else stream.pipe(res);
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const port = Number(process.env.PORT ?? 7651);
  await serve(port);
  console.log(`· the site → http://localhost:${port}`);
}
