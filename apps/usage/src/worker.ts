import { UsagePing } from '@offivelle/protocol';

/**
 * Offivelle Bots' anonymous usage counter: a Cloudflare Worker with a D1 database. It only receives
 * what the app showed the owner before they said yes (packages/protocol/src/usage.ts), one ping
 * per install per day. No IP address, cookie or user agent is stored; pings older than 400 days
 * are deleted; turning counts off in the app deletes that install's pings here too.
 *
 *   POST   /v1/ping          one ping (the day is set here, not by the app)
 *   DELETE /v1/ping/:id      forget an install
 *   GET    /v1/stats         weekly active companies and retention (Bearer STATS_TOKEN)
 *
 * It also receives problem reports and ideas: only when an owner pressed Send on the report
 * screen, which showed them every character first (apps/web/src/hud/Report.tsx).
 *
 *   POST   /v1/report        one report: stored, and forwarded by email when MAIL is set up
 *   GET    /v1/reports       the newest reports (Bearer STATS_TOKEN)
 */

/** The part of Cloudflare D1 this uses (kept small so tests can run it on SQLite). */
export interface Db {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
}
export interface Env {
  DB: Db;
  /** Who may read the numbers (set with `wrangler secret put STATS_TOKEN`). */
  STATS_TOKEN?: string;
  /** Cloudflare Email Routing's send binding: reports are forwarded to REPORT_TO when both are set. */
  MAIL?: { send(message: unknown): Promise<void> };
  /** The makers' inbox (a verified Email Routing destination). */
  REPORT_TO?: string;
  /** The sender address on the Worker's own domain, e.g. reports@offivelle.com. */
  REPORT_FROM?: string;
}

const KEEP_DAYS = 400;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const today = (now = new Date()) => now.toISOString().slice(0, 10);

async function ping(request: Request, env: Env, now: Date): Promise<Response> {
  if (Number(request.headers.get('content-length') ?? 0) > 2048) return json({ error: 'too large' }, 413);
  let body: unknown;
  try {
    body = JSON.parse((await request.text()).slice(0, 2048));
  } catch {
    return json({ error: 'not JSON' }, 400);
  }
  const parsed = UsagePing.safeParse(body);
  if (!parsed.success) return json({ error: 'not an Offivelle Bots usage ping' }, 400);
  const p = parsed.data;
  // One row per install per day: a second ping that day updates it.
  await env.DB.prepare(
    `INSERT INTO pings (id, day, version, app, os, arch, brains, agents, jobs)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id, day) DO UPDATE SET version = excluded.version, app = excluded.app,
       os = excluded.os, arch = excluded.arch, brains = excluded.brains,
       agents = excluded.agents, jobs = excluded.jobs`,
  )
    .bind(p.id, today(now), p.version, p.app, p.os, p.arch, [...p.brains].sort().join(','), p.agents, p.jobs)
    .run();
  return new Response(null, { status: 204 });
}

async function forget(id: string, env: Env): Promise<Response> {
  if (!UsagePing.shape.id.safeParse(id).success) return json({ error: 'bad id' }, 400);
  await env.DB.prepare('DELETE FROM pings WHERE id = ?').bind(id).run();
  return new Response(null, { status: 204 });
}

/** How many came back between `from` and `to` days after their first day (cohorts old enough to know). */
async function retention(env: Env, day: string, from: number, to: number) {
  const row = await env.DB.prepare(
    `WITH firsts AS (SELECT id, MIN(day) AS first FROM pings GROUP BY id)
     SELECT COUNT(*) AS cohort,
       COALESCE(SUM(EXISTS (SELECT 1 FROM pings p WHERE p.id = firsts.id
         AND p.day BETWEEN date(firsts.first, ?) AND date(firsts.first, ?))), 0) AS kept
     FROM firsts WHERE first <= date(?, ?)`,
  )
    .bind(`+${from} day`, `+${to} day`, day, `-${to + 1} day`)
    .first<{ cohort: number; kept: number }>();
  const cohort = row?.cohort ?? 0;
  const kept = row?.kept ?? 0;
  return { cohort, kept, rate: cohort ? Math.round((kept / cohort) * 1000) / 10 : null };
}

export async function stats(env: Env, now = new Date()) {
  const day = today(now);
  const week = `date('${day}', '-6 day')`;
  const count = async (sql: string) => (await env.DB.prepare(sql).bind().first<{ n: number }>())?.n ?? 0;
  const groups = async (column: string) =>
    (
      await env.DB.prepare(
        `SELECT ${column} AS key, COUNT(DISTINCT id) AS n FROM pings WHERE day >= ${week} GROUP BY ${column} ORDER BY n DESC`,
      )
        .bind()
        .all<{ key: string; n: number }>()
    ).results;
  return {
    day,
    installs: await count('SELECT COUNT(DISTINCT id) AS n FROM pings'),
    activeThisWeek: await count(`SELECT COUNT(DISTINCT id) AS n FROM pings WHERE day >= ${week}`),
    /** The North Star: installs whose team finished at least one task this week. */
    weeklyActiveCompanies: await count(
      `SELECT COUNT(DISTINCT id) AS n FROM pings WHERE day >= ${week} AND jobs <> '0'`,
    ),
    day7: await retention(env, day, 7, 13),
    day30: await retention(env, day, 28, 34),
    thisWeek: {
      versions: await groups('version'),
      brains: await groups('brains'),
      systems: await groups(`os || ' ' || arch`),
    },
  };
}

/** At most this many reports a day are kept: nobody can fill the database or the inbox. */
const REPORTS_A_DAY = 300;
const REPORT_MAX_BYTES = 64 * 1024;

/** The report as the email and the stored row carry it. */
export function reportBody(r: {
  kind: string;
  message: string;
  diagnostics?: unknown;
  pageErrors?: string;
}): string {
  const lines = [r.message];
  if (r.diagnostics)
    lines.push('', '--- About the computer and company ---', JSON.stringify(r.diagnostics, null, 2));
  if (r.pageErrors) lines.push('', '--- What the window saw go wrong ---', r.pageErrors);
  return lines.join('\n');
}

const base64 = (text: string) => {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** A plain-text email, as raw MIME (headers are ASCII; subject and body travel as base64). */
export function reportEmail(from: string, to: string, subject: string, body: string, now: Date): string {
  const wrapped = base64(body).replace(/(.{76})/g, '$1\r\n');
  return [
    `From: Offivelle Bots reports <${from}>`,
    `To: <${to}>`,
    `Subject: =?utf-8?B?${base64(subject)}?=`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${now.getTime()}.${Math.random().toString(36).slice(2)}@${from.split('@')[1] ?? 'offivelle.com'}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapped,
  ].join('\r\n');
}

function reportShape(body: unknown): {
  kind: 'problem' | 'idea' | 'crash';
  message: string;
  diagnostics?: Record<string, unknown>;
  pageErrors?: string;
} | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.v !== 1 || (b.kind !== 'problem' && b.kind !== 'idea' && b.kind !== 'crash')) return null;
  if (typeof b.message !== 'string' || b.message.trim().length < 3 || b.message.length > 4000) return null;
  if (b.diagnostics !== undefined && (typeof b.diagnostics !== 'object' || b.diagnostics === null))
    return null;
  if (b.pageErrors !== undefined && (typeof b.pageErrors !== 'string' || b.pageErrors.length > 12_000))
    return null;
  return {
    kind: b.kind,
    message: b.message.trim(),
    ...(b.diagnostics ? { diagnostics: b.diagnostics as Record<string, unknown> } : {}),
    ...(typeof b.pageErrors === 'string' && b.pageErrors ? { pageErrors: b.pageErrors } : {}),
  };
}

async function report(request: Request, env: Env, now: Date): Promise<Response> {
  if (Number(request.headers.get('content-length') ?? 0) > REPORT_MAX_BYTES)
    return json({ error: 'too large' }, 413);
  const text = await request.text();
  if (text.length > REPORT_MAX_BYTES) return json({ error: 'too large' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'not JSON' }, 400);
  }
  const r = reportShape(body);
  if (!r) return json({ error: 'not an Offivelle Bots report' }, 400);
  const day = today(now);
  const sofar =
    (await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE day = ?').bind(day).first<{ n: number }>())
      ?.n ?? 0;
  if (sofar >= REPORTS_A_DAY) return json({ error: 'too many reports today' }, 429);
  const app = (r.diagnostics?.app ?? {}) as { version?: unknown; platform?: unknown };
  const version = typeof app.version === 'string' ? app.version.slice(0, 20) : '';
  const os = typeof app.platform === 'string' ? app.platform.slice(0, 20) : '';
  const details = reportBody(r);
  await env.DB.prepare(
    'INSERT INTO reports (day, at, kind, version, os, message, details) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(day, now.toISOString(), r.kind, version, os, r.message, details)
    .run();
  // Stored first: a mail problem never loses a report.
  if (env.MAIL && env.REPORT_TO && env.REPORT_FROM) {
    try {
      const { EmailMessage } = (await import(/* @vite-ignore */ 'cloudflare:email' as string)) as {
        EmailMessage: new (from: string, to: string, raw: string) => unknown;
      };
      const subject = `[${r.kind}] ${[version, os].filter(Boolean).join(' ')} ${r.message.replace(/\s+/g, ' ').slice(0, 70)}`;
      await env.MAIL.send(
        new EmailMessage(
          env.REPORT_FROM,
          env.REPORT_TO,
          reportEmail(env.REPORT_FROM, env.REPORT_TO, subject, details, now),
        ),
      );
    } catch {
      // kept in the database; readable at /v1/reports
    }
  }
  return json({ ok: true });
}

async function reports(env: Env): Promise<Response> {
  const rows = await env.DB.prepare(
    'SELECT id, at, kind, version, os, message, details FROM reports ORDER BY id DESC LIMIT 100',
  )
    .bind()
    .all();
  return json({ reports: rows.results });
}

export async function cleanUp(env: Env, now = new Date()) {
  await env.DB.prepare('DELETE FROM pings WHERE day < date(?, ?)')
    .bind(today(now), `-${KEEP_DAYS} day`)
    .run();
  await env.DB.prepare('DELETE FROM reports WHERE day < date(?, ?)')
    .bind(today(now), `-${KEEP_DAYS} day`)
    .run();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const now = new Date();
    if (request.method === 'POST' && url.pathname === '/v1/ping') return ping(request, env, now);
    const del = /^\/v1\/ping\/([\w-]+)$/.exec(url.pathname);
    if (request.method === 'DELETE' && del) return forget(del[1] as string, env);
    if (request.method === 'POST' && url.pathname === '/v1/report') return report(request, env, now);
    if (request.method === 'GET' && (url.pathname === '/v1/stats' || url.pathname === '/v1/reports')) {
      const auth = request.headers.get('authorization') ?? '';
      if (!env.STATS_TOKEN || auth !== `Bearer ${env.STATS_TOKEN}`)
        return json({ error: 'unauthorized' }, 401);
      return url.pathname === '/v1/stats' ? json(await stats(env, now)) : reports(env);
    }
    return json({ error: 'not found' }, 404);
  },
  /** Daily (wrangler.toml cron): delete old pings. */
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await cleanUp(env);
  },
};
