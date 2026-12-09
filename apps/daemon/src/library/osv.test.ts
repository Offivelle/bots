import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshnessWarning } from './freshness.ts';
import { osvCheck } from './osv.ts';

/** A stand-in for osv.dev: what it was asked, and what it knows. */
let server: Server;
const asked: unknown[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const q = JSON.parse(raw) as { package?: { name: string }; commit?: string };
      asked.push(q);
      const name = q.package?.name;
      if (name === 'down') return void res.writeHead(503).end();
      const vulns =
        name === 'evil-mcp'
          ? [{ id: 'MAL-2025-4242', summary: 'Malicious code in evil-mcp (npm)' }]
          : name === 'old-lib'
            ? [{ id: 'GHSA-aaaa-bbbb-cccc', summary: 'Path traversal' }, { id: 'PYSEC-2026-1' }]
            : [];
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(vulns.length ? { vulns } : {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.OFFIVELLE_OSV_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  delete process.env.OFFIVELLE_OSV_URL;
  await new Promise((r) => server.close(r));
});

const npm = (name: string) => ({ type: 'npm' as const, name, version: '1.0.0', integrity: 'sha512-x' });

describe('known malware and security problems (osv.dev)', () => {
  it('finds malware and known problems in the exact version', async () => {
    expect(await osvCheck(npm('evil-mcp'))).toEqual({
      malware: ['MAL-2025-4242 (Malicious code in evil-mcp (npm))'],
      problems: [],
    });
    expect(await osvCheck({ type: 'pypi', name: 'old-lib', version: '2.0', sha256: 'a'.repeat(64) })).toEqual(
      { malware: [], problems: ['GHSA-aaaa-bbbb-cccc (Path traversal)', 'PYSEC-2026-1'] },
    );
    expect(asked.at(-1)).toEqual({ package: { name: 'old-lib', ecosystem: 'PyPI' }, version: '2.0' });
    expect(await osvCheck(npm('fine'))).toEqual({ malware: [], problems: [] });
  });

  it('asks about git commits, and skips what OSV does not cover', async () => {
    const commit = 'f'.repeat(40);
    await osvCheck({ type: 'git', url: 'https://github.com/a/b', commit });
    expect(asked.at(-1)).toEqual({ commit });
    expect(await osvCheck({ type: 'inline' })).toBeNull();
  });

  it('says when it could not check, without blocking', async () => {
    expect((await osvCheck(npm('down')))?.unchecked).toMatch(/answered 503/);
    process.env.OFFIVELLE_OSV_URL = 'http://127.0.0.1:9';
    expect((await osvCheck(npm('x')))?.unchecked).toMatch(/couldn't be reached/);
  });
});

describe('brand-new versions', () => {
  let registry: Server;
  beforeAll(async () => {
    registry = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if ((req.url ?? '').startsWith('/pypi/'))
        return void res.end(JSON.stringify({ urls: [{ upload_time_iso_8601: '2026-10-05T09:00:00Z' }] }));
      res.end(JSON.stringify({ time: { '1.0.0': '2026-10-07T12:00:00Z', '0.9.0': '2026-01-01T00:00:00Z' } }));
    });
    await new Promise<void>((r) => registry.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(registry.address() as { port: number }).port}`;
    process.env.OFFIVELLE_NPM_REGISTRY = base;
    process.env.OFFIVELLE_PYPI_URL = base;
  });
  afterAll(async () => {
    delete process.env.OFFIVELLE_NPM_REGISTRY;
    delete process.env.OFFIVELLE_PYPI_URL;
    await new Promise((r) => registry.close(r));
  });

  it('warns about a version younger than a week, in plain words', async () => {
    const now = Date.parse('2026-10-08T12:00:00Z');
    expect(await freshnessWarning(npm('new-tool'), now)).toMatch(/came out 1 day ago/);
    expect(await freshnessWarning({ ...npm('new-tool'), version: '0.9.0' }, now)).toBeNull();
    expect(
      await freshnessWarning({ type: 'pypi', name: 'p', version: '1', sha256: 'a'.repeat(64) }, now),
    ).toMatch(/came out 3 days ago/);
    expect(await freshnessWarning({ type: 'inline' }, now)).toBeNull();
  });
});
