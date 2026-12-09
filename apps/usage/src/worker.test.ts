import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import worker, { cleanUp, type Db, type Env, reportEmail, stats } from './worker.ts';

/** Cloudflare D1's API on Node's own SQLite: the same SQL runs in tests and in production. */
function d1(): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec(readFileSync(join(import.meta.dirname, '..', 'schema.sql'), 'utf8'));
  return {
    raw,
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
}

const ID = '3f8e2c1a-9b7d-4e5f-8a6b-1c2d3e4f5a6b';
const ping = (over: Record<string, unknown> = {}) => ({
  v: 1,
  id: ID,
  version: '0.2.0',
  app: 'desktop',
  os: 'mac',
  arch: 'arm64',
  brains: ['codex', 'claude'],
  agents: '2-5',
  jobs: '3-9',
  ...over,
});
const post = (env: Env, body: unknown) =>
  worker.fetch(
    new Request('https://usage.test/v1/ping', { method: 'POST', body: JSON.stringify(body) }),
    env,
  );
/** Write a row as if it arrived on a given day. */
const on = (db: ReturnType<typeof d1>, id: string, day: string, jobs = '1-2') =>
  db.raw
    .prepare(
      "INSERT INTO pings (id, day, version, app, os, arch, brains, agents, jobs) VALUES (?, ?, '0.2.0', 'desktop', 'mac', 'arm64', 'codex', '1', ?)",
    )
    .run(id, day, jobs);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('the usage counter', () => {
  it('keeps one row per install per day, and nothing that identifies a person', async () => {
    const db = d1();
    const env = { DB: db };
    expect((await post(env, ping())).status).toBe(204);
    expect((await post(env, ping({ jobs: '10+' }))).status).toBe(204);
    const rows = db.raw.prepare('SELECT * FROM pings').all() as Array<Record<string, string>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: ID, jobs: '10+', brains: 'claude,codex' });
    // Only these columns exist: no IP, no user agent, no names.
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      ['agents', 'app', 'arch', 'brains', 'day', 'id', 'jobs', 'os', 'version'].sort(),
    );
  });

  it('refuses anything that is not exactly a usage ping', async () => {
    const env = { DB: d1() };
    for (const bad of [
      ping({ email: 'a@b.c' }),
      ping({ id: 'not-an-id' }),
      ping({ jobs: '12' }),
      ping({ version: '1.0 ; DROP TABLE pings' }),
      'hello',
    ])
      expect((await post(env, bad)).status, JSON.stringify(bad)).toBe(400);
    const big = await worker.fetch(
      new Request('https://usage.test/v1/ping', {
        method: 'POST',
        headers: { 'content-length': '5000' },
        body: 'x'.repeat(5000),
      }),
      env,
    );
    expect(big.status).toBe(413);
  });

  it('forgets an install on request (turning counts off in the app)', async () => {
    const db = d1();
    const env = { DB: db };
    await post(env, ping());
    const res = await worker.fetch(
      new Request(`https://usage.test/v1/ping/${ID}`, { method: 'DELETE' }),
      env,
    );
    expect(res.status).toBe(204);
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM pings').get()).toEqual({ n: 0 });
  });

  it('counts weekly active companies and day-7 / day-30 retention', async () => {
    const db = d1();
    const env = { DB: db, STATS_TOKEN: 'secret' };
    const now = new Date('2026-12-31T12:00:00Z');
    // Ten installs started on Nov 1: 4 came back a week later, 2 still there a month later.
    for (let i = 0; i < 10; i++) on(db, uuid(i), '2026-11-01');
    for (let i = 0; i < 4; i++) on(db, uuid(i), '2026-11-09');
    for (let i = 0; i < 2; i++) on(db, uuid(i), '2026-12-01');
    // This week: three installs used it, two finished work.
    on(db, uuid(20), '2026-12-29', '3-9');
    on(db, uuid(21), '2026-12-30', '1-2');
    on(db, uuid(22), '2026-12-31', '0');
    const s = await stats(env, now);
    expect(s.weeklyActiveCompanies).toBe(2);
    expect(s.activeThisWeek).toBe(3);
    expect(s.installs).toBe(13);
    // Day 7 counts only cohorts at least two weeks old; the Nov 1 cohort and nobody else.
    expect(s.day7).toMatchObject({ cohort: 10, kept: 4, rate: 40 });
    expect(s.day30).toMatchObject({ cohort: 10, kept: 2, rate: 20 });
    // The numbers are private.
    const anon = await worker.fetch(new Request('https://usage.test/v1/stats'), env);
    expect(anon.status).toBe(401);
    // Old rows go.
    on(db, uuid(30), '2025-01-01');
    await cleanUp(env, now);
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM pings WHERE id = ?').get(uuid(30))).toEqual({ n: 0 });
  });
});

describe('problem reports and ideas', () => {
  const send = (env: Env, body: unknown) =>
    worker.fetch(
      new Request('https://usage.test/v1/report', { method: 'POST', body: JSON.stringify(body) }),
      env,
    );
  const good = {
    v: 1,
    kind: 'problem',
    message: 'The first job never finished.',
    diagnostics: { app: { version: '0.2.0', platform: 'darwin' }, company: { agents: 3 } },
    pageErrors: '[window] 3s ago: boom',
  };

  it('stores what the owner sent, and nothing about who sent it', async () => {
    const db = d1();
    const res = await send({ DB: db }, good);
    expect(res.status).toBe(200);
    const rows = db.raw.prepare('SELECT * FROM reports').all() as Array<Record<string, string>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'problem', version: '0.2.0', os: 'darwin', message: good.message });
    expect(rows[0]?.details).toContain('"agents": 3');
    expect(rows[0]?.details).toContain('boom');
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      'at',
      'day',
      'details',
      'id',
      'kind',
      'message',
      'os',
      'version',
    ]);
  });

  it('refuses what is not a report, and anything too big', async () => {
    const env = { DB: d1() };
    for (const bad of [
      {},
      { ...good, v: 2 },
      { ...good, kind: 'spam' },
      { ...good, message: 'x' },
      { ...good, diagnostics: 'text' },
    ]) {
      expect((await send(env, bad)).status).toBe(400);
    }
    expect((await send(env, { ...good, pageErrors: 'x'.repeat(70_000) })).status).toBe(413);
    expect(
      (
        await worker.fetch(
          new Request('https://usage.test/v1/report', { method: 'POST', body: 'not json' }),
          env,
        )
      ).status,
    ).toBe(400);
  });

  it('takes a crash report the same way (the app sends one only after the owner said yes)', async () => {
    const db = d1();
    const res = await send(
      { DB: db },
      {
        v: 1,
        kind: 'crash',
        message: 'screen:panel: TypeError: x is undefined',
        diagnostics: { app: { version: '0.2.0', platform: 'darwin' } },
        pageErrors: 'TypeError: x is undefined\n    at Panel (~/app/panel.js:10:5)',
      },
    );
    expect(res.status).toBe(200);
    const rows = db.raw.prepare('SELECT kind, version, message FROM reports').all();
    expect(rows).toEqual([
      { kind: 'crash', version: '0.2.0', message: 'screen:panel: TypeError: x is undefined' },
    ]);
  });

  it('stops at a daily limit, so nobody can fill the database or the inbox', async () => {
    const db = d1();
    const day = new Date().toISOString().slice(0, 10);
    const insert = db.raw.prepare(
      "INSERT INTO reports (day, at, kind, version, os, message, details) VALUES (?, '', 'idea', '', '', 'm', 'd')",
    );
    for (let i = 0; i < 300; i++) insert.run(day);
    expect((await send({ DB: db }, good)).status).toBe(429);
  });

  it('lets only the makers read reports, newest first', async () => {
    const db = d1();
    const env = { DB: db, STATS_TOKEN: 'secret-token' };
    await send(env, good);
    await send(env, { v: 1, kind: 'idea', message: 'A weekly summary would be nice.' });
    const get = (auth?: string) =>
      worker.fetch(
        new Request('https://usage.test/v1/reports', auth ? { headers: { authorization: auth } } : {}),
        env,
      );
    expect((await get()).status).toBe(401);
    expect((await get('Bearer wrong')).status).toBe(401);
    const body = (await (await get('Bearer secret-token')).json()) as { reports: Array<{ kind: string }> };
    expect(body.reports.map((r) => r.kind)).toEqual(['idea', 'problem']);
  });

  it('deletes reports after 400 days', async () => {
    const db = d1();
    db.raw
      .prepare(
        "INSERT INTO reports (day, at, kind, version, os, message, details) VALUES ('2024-01-01', '', 'idea', '', '', 'old', 'd')",
      )
      .run();
    await send({ DB: db }, good);
    await cleanUp({ DB: db });
    expect(
      (db.raw.prepare('SELECT message FROM reports').all() as Array<{ message: string }>).map(
        (r) => r.message,
      ),
    ).toEqual([good.message]);
  });

  it('writes an email any mail program can read, whatever language the report is in', () => {
    const raw = reportEmail(
      'reports@offivelle.com',
      'owner@example.com',
      '[problem] 0.2.0 Büro läuft nicht',
      'Zeile eins\nسطر ثانٍ',
      new Date('2026-11-15T00:00:00Z'),
    );
    const [head, body] = raw.split('\r\n\r\n');
    expect(head).toContain('From: Offivelle Bots reports <reports@offivelle.com>');
    expect(head).toContain('To: <owner@example.com>');
    expect(head).toMatch(/Subject: =\?utf-8\?B\?[A-Za-z0-9+/=]+\?=/);
    // Headers are plain ASCII.
    expect(/^[\x20-\x7e\r\n]*$/.test(head ?? '')).toBe(true);
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob((body ?? '').replace(/\r\n/g, '')), (c) => c.charCodeAt(0)),
    );
    expect(decoded).toBe('Zeile eins\nسطر ثانٍ');
  });
});
