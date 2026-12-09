import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { backupNow, listBackups } from './backup.ts';
import { EventLog } from './event-log.ts';
import { serveWeb } from './web.ts';

const dir = mkdtempSync(join(tmpdir(), 'offivelle-web-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('serving the built world', () => {
  it('serves files, falls back to the app for pages, and never leaves the folder', async () => {
    const dist = join(dir, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Offivelle Bots</title>');
    writeFileSync(join(dist, 'assets', 'index-abc123.js'), 'console.log(1)');
    writeFileSync(join(dir, 'secret.txt'), 'nope');
    const app = Fastify();
    app.get('/v1/health', async () => ({ ok: true }));
    serveWeb(app, dist);
    const get = (url: string) => app.inject({ method: 'GET', url });
    expect((await get('/')).body).toContain('Offivelle Bots');
    const js = await get('/assets/index-abc123.js');
    expect(js.headers['content-type']).toContain('text/javascript');
    expect(js.headers['cache-control']).toContain('immutable');
    expect((await get('/some/page')).body).toContain('Offivelle Bots');
    expect((await get('/assets/missing.glb')).statusCode).toBe(404);
    expect((await get('/../secret.txt')).body).not.toContain('nope');
    expect((await get('/%2e%2e/secret.txt')).body).not.toContain('nope');
    expect((await get('/v1/health')).json()).toEqual({ ok: true });
  });

  it('compresses text, caches versioned files for good, and answers an unchanged file with 304', async () => {
    const dist = join(dir, 'dist2');
    mkdirSync(join(dist, 'assets', 'world'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Offivelle Bots</title>');
    const code = `export const a = ${JSON.stringify('x'.repeat(20_000))};`;
    writeFileSync(join(dist, 'assets', 'Dialogs-a1B2c3D4.js'), code);
    writeFileSync(join(dist, 'assets', 'world', 'shell.glb'), Buffer.alloc(50_000, 7));
    const app = Fastify();
    serveWeb(app, dist);
    const get = (url: string, headers: Record<string, string> = {}, remoteAddress = '127.0.0.1') =>
      app.inject({ method: 'GET', url, headers, remoteAddress });

    // A code-split chunk: compressed (Brotli first), and cached for good (its name has a hash).
    const br = await get('/assets/Dialogs-a1B2c3D4.js', { 'accept-encoding': 'gzip, deflate, br' });
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers['cache-control']).toContain('immutable');
    expect(br.rawPayload.length).toBeLessThan(code.length / 10);
    expect(brotliDecompressSync(br.rawPayload).toString()).toBe(code);
    const gz = await get('/assets/Dialogs-a1B2c3D4.js', { 'accept-encoding': 'gzip' });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gz.rawPayload).toString()).toBe(code);
    expect((await get('/assets/Dialogs-a1B2c3D4.js')).body).toBe(code);

    // A model without a version: revalidated, and unchanged means 304 with no body.
    const glb = await get('/assets/world/shell.glb', { 'accept-encoding': 'br' });
    expect(glb.headers['cache-control']).toBe('no-cache');
    expect(glb.headers['content-encoding']).toBeUndefined(); // this Mac: not worth compressing
    expect(glb.rawPayload.length).toBe(50_000);
    const again = await get('/assets/world/shell.glb', { 'if-none-match': String(glb.headers.etag) });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
    // Another device (a phone on the home network) gets it compressed; a versioned URL is kept.
    const phone = await get('/assets/world/shell.glb?v=2', { 'accept-encoding': 'br' }, '192.168.1.20');
    expect(phone.headers['content-encoding']).toBe('br');
    expect(phone.headers['cache-control']).toContain('immutable');
    // The page itself is always checked again.
    expect((await get('/?v=2')).headers['cache-control']).toBe('no-cache');
  });
});

describe('backups', () => {
  it('copies the whole history, owner-only, and keeps the newest 14', async () => {
    process.env.OFFIVELLE_HOME = join(dir, 'home');
    mkdirSync(process.env.OFFIVELLE_HOME, { recursive: true });
    const log = new EventLog(join(process.env.OFFIVELLE_HOME, 'world.db'));
    log.append({ source: 'user', kind: 'message', agentId: 'ceo', text: 'hello' });
    const b = await backupNow(log);
    expect(b.bytes).toBeGreaterThan(0);
    if (process.platform !== 'win32') expect(statSync(b.path).mode & 0o777).toBe(0o600); // (Windows has no such permission bits)
    const copy = new EventLog(b.path);
    expect(copy.since(0).map((e) => e.text)).toContain('hello');
    copy.close();
    for (let i = 0; i < 16; i++)
      writeFileSync(
        join(
          process.env.OFFIVELLE_HOME,
          'backups',
          `world-2000-01-${String(i + 1).padStart(2, '0')}-0000.db`,
        ),
        '',
      );
    await backupNow(log);
    expect(listBackups()).toHaveLength(14);
    log.close();
  });
});
