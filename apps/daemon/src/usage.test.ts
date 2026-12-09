import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import worker, { type Db } from '../../usage/src/worker.ts';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { Usage } from './usage.ts';

/** The real counter (apps/usage) on Node's SQLite, behind a local HTTP server. */
function counter() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(readFileSync(join(import.meta.dirname, '../../usage/schema.sql'), 'utf8'));
  const db: Db = {
    prepare: (sql) => ({
      bind: (...values) => {
        const stmt = raw.prepare(sql);
        const args = values as Array<string | number | null>;
        return {
          run: async () => stmt.run(...args),
          all: async <T>() => ({ results: stmt.all(...args) as T[] }),
          first: async <T>() => (stmt.get(...args) ?? null) as T | null,
        };
      },
    }),
  };
  const bodies: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      if (body) bodies.push(body);
      const response = await worker.fetch(
        new Request(`http://counter${req.url}`, {
          method: req.method,
          ...(body ? { body, headers: { 'content-type': 'application/json' } } : {}),
        }),
        { DB: db },
      );
      res.writeHead(response.status, { 'content-type': 'application/json' });
      res.end(await response.text());
    });
  });
  return { raw, server, bodies };
}

let dir: string;
let log: EventLog;
let hub: Hub;
let c: ReturnType<typeof counter>;
let url: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mw-usage-'));
  process.env.OFFIVELLE_HOME = dir;
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  c = counter();
  await new Promise<void>((r) => c.server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(c.server.address() as AddressInfo).port}`;
});
afterEach(() => {
  (c.server as Server).close();
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
});
const rows = () => c.raw.prepare('SELECT * FROM pings').all() as Array<Record<string, string>>;

describe('anonymous usage counts', () => {
  it('sends nothing until the owner says yes', async () => {
    const usage = new Usage(log, { url, version: '0.2.0' });
    expect(usage.status()).toMatchObject({ enabled: false, asked: false });
    expect(await usage.sendIfDue()).toBe(false);
    expect(c.bodies).toEqual([]);
  });

  it('after a yes, sends exactly the preview, once a day — counts only', async () => {
    const usage = new Usage(log, { url, version: '0.2.0' });
    const before = usage.preview();
    await usage.set(true);
    expect(c.bodies).toHaveLength(1);
    const sent = JSON.parse(c.bodies[0] as string);
    // The owner saw this exact payload (with their new id).
    expect(sent).toEqual({ ...before, id: usage.status().preview.id });
    expect(Object.keys(sent).sort()).toEqual([
      'agents',
      'app',
      'arch',
      'brains',
      'id',
      'jobs',
      'os',
      'v',
      'version',
    ]);
    expect(sent).toMatchObject({ version: '0.2.0', agents: '1', jobs: '0', brains: ['claude'] });
    // No company name, no agent names, no task titles anywhere in it.
    const company = log.state.company.name;
    expect(c.bodies[0]).not.toContain(company);
    expect(c.bodies[0]).not.toContain('CEO');
    expect(rows()).toHaveLength(1);
    // Already sent today.
    expect(await usage.sendIfDue()).toBe(false);
    expect(c.bodies).toHaveLength(1);
  });

  it('saying no deletes what the counter has, and a later yes is a new install id', async () => {
    const usage = new Usage(log, { url, version: '0.2.0' });
    await usage.set(true);
    const first = usage.status().preview.id;
    await usage.set(false);
    expect(rows()).toHaveLength(0);
    expect(usage.status()).toMatchObject({ enabled: false, asked: true });
    await usage.set(true);
    expect(usage.status().preview.id).not.toBe(first);
  });

  it('with no counter address set, it never sends', async () => {
    delete process.env.OFFIVELLE_USAGE_URL;
    const usage = new Usage(log, { version: '0.2.0' });
    await usage.set(true);
    expect(await usage.sendIfDue()).toBe(false);
    expect(c.bodies).toEqual([]);
  });
});
