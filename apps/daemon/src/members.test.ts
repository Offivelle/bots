import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const owner = { ...host, authorization: `Bearer ${tokens.admin}` };

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

async function until(check: () => boolean, ms = 8000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-members-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  app = await buildServer(log, hub, tokens, runner);
});

afterEach(async () => {
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Invite someone and open their link: returns the headers that act as them. */
async function invite(name: string, role: string, departments?: string[]) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/members',
    headers: owner,
    payload: { name, role, departments },
  });
  expect(res.statusCode).toBe(201);
  const { member, link } = res.json() as { member: { id: string }; link: string };
  const url = new URL(link);
  const opened = await app.inject({ method: 'GET', url: `${url.pathname}${url.search}`, headers: host });
  expect(opened.statusCode).toBe(302);
  const cookie = String(opened.headers['set-cookie']).split(';')[0] as string;
  // The link works once.
  expect(
    (await app.inject({ method: 'GET', url: `${url.pathname}${url.search}`, headers: host })).statusCode,
  ).toBe(401);
  return { id: member.id, headers: { ...host, cookie } };
}

const hire = async (name: string, departmentId: string, positionId: string) =>
  (
    (
      await app.inject({
        method: 'POST',
        url: '/v1/agents',
        headers: owner,
        payload: { name, departmentId, positionId },
      })
    ).json() as {
      id: string;
    }
  ).id;

/** An agent asks to run a risky command (waits at the Front Desk until someone decides). */
const askToPush = (agentId: string) => {
  const token = runner.tokens.issue({
    agentId,
    runId: `r-${agentId}`,
    cwd: join(dir, 'workspaces', agentId),
  });
  return app.inject({
    method: 'POST',
    url: '/v1/runs/hook',
    headers: { ...host, authorization: `Bearer ${token}` },
    payload: { tool_name: 'Bash', tool_input: { command: 'git push origin main' } },
  });
};
const pendingFor = (agentId: string) =>
  Object.values(log.state.approvals).find((a) => a.status === 'pending' && a.requestedBy === agentId);

describe('your team inside (Phase 11)', () => {
  it('a viewer watches everything and changes nothing', async () => {
    const viewer = await invite('Vic', 'viewer');
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: viewer.headers })).statusCode).toBe(
      200,
    );
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers: viewer.headers })).json(),
    ).toMatchObject({ name: 'Vic', role: 'viewer' });
    for (const [method, url] of [
      ['POST', '/v1/agents/ceo/chat'],
      ['POST', '/v1/tasks'],
      ['POST', '/v1/killswitch'],
      ['PATCH', '/v1/company'],
      ['POST', '/v1/members'],
    ] as const) {
      expect((await app.inject({ method, url, headers: viewer.headers, payload: {} })).statusCode, url).toBe(
        403,
      );
    }
    // The owner's things stay the owner's, even to read.
    for (const url of ['/v1/phone', '/v1/brains/keys', '/v1/backups']) {
      expect((await app.inject({ method: 'GET', url, headers: viewer.headers })).statusCode, url).toBe(403);
    }
  });

  it('a member talks to agents and gives tasks, signed with their name', async () => {
    const member = await invite('Mo', 'member');
    const said = await app.inject({
      method: 'POST',
      url: '/v1/agents/ceo/chat',
      headers: member.headers,
      payload: { content: 'status please' },
    });
    expect(said.statusCode).toBe(202);
    await until(() =>
      log.chat('ceo').some((m) => m.from === 'owner' && m.content.startsWith('[Mo, member]')),
    );
    const task = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: member.headers,
      payload: { assigneeId: 'ceo', title: 'Plan the week' },
    });
    expect((task.json() as { createdBy: string }).createdBy).toBe(member.id);
    // But not decide approvals.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/approvals/x',
          headers: member.headers,
          payload: { decision: 'approve' },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("approvals go to the right person: a manager decides their department's, the owner decides all", async () => {
    const manager = await invite('Mia', 'manager', ['engineering']);
    const eng = await hire('Ada', 'engineering', 'software-engineer');
    const mkt = await hire('Nora', 'marketing', 'content-writer');

    const engAsk = askToPush(eng);
    await until(() => !!pendingFor(eng));
    const ok = await app.inject({
      method: 'POST',
      url: `/v1/approvals/${pendingFor(eng)?.id}`,
      headers: manager.headers,
      payload: { decision: 'approve' },
    });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { decidedBy: string }).decidedBy).toBe('Mia');
    expect(
      ((await engAsk).json() as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput
        .permissionDecision,
    ).toBe('allow');

    const mktAsk = askToPush(mkt);
    await until(() => !!pendingFor(mkt));
    const wrongDept = await app.inject({
      method: 'POST',
      url: `/v1/approvals/${pendingFor(mkt)?.id}`,
      headers: manager.headers,
      payload: { decision: 'approve' },
    });
    expect(wrongDept.statusCode).toBe(403);
    expect((wrongDept.json() as { error: string }).error).toContain('manager of that agent');
    const byOwner = await app.inject({
      method: 'POST',
      url: `/v1/approvals/${pendingFor(mkt)?.id}`,
      headers: owner,
      payload: { decision: 'deny' },
    });
    expect((byOwner.json() as { decidedBy: string }).decidedBy).toBe('the owner');
    await mktAsk;

    // Every change is in the audit log, with who made it.
    const audit = log.recent(500).filter((e) => e.kind === 'audit');
    expect(
      audit.some(
        (e) =>
          (e.data?.actor as { name?: string } | undefined)?.name === 'Mia' &&
          e.data?.route === '/v1/approvals/:id' &&
          e.data?.status === 200,
      ),
    ).toBe(true);
    expect(
      audit.some(
        (e) => (e.data?.actor as { name?: string } | undefined)?.name === 'Mia' && e.data?.status === 403,
      ),
    ).toBe(true);
  });

  it('a manager can stop everything; only an admin or the owner starts it again', async () => {
    const manager = await invite('Mia', 'manager');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/killswitch',
          headers: manager.headers,
          payload: { engaged: true },
        })
      ).statusCode,
    ).toBe(200);
    expect(log.state.killswitch).toBe(true);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/killswitch',
          headers: manager.headers,
          payload: { engaged: false },
        })
      ).statusCode,
    ).toBe(403);
    const admin = await invite('Al', 'admin');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/killswitch',
          headers: admin.headers,
          payload: { engaged: false },
        })
      ).statusCode,
    ).toBe(200);
    expect(log.state.killswitch).toBe(false);
    // Admins still can't touch people, keys or company billing.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/members',
          headers: admin.headers,
          payload: { name: 'X', role: 'admin' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/v1/company',
          headers: admin.headers,
          payload: { dailyBudgetUsd: 1 },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('shows who is online, and removing someone ends their access at once', async () => {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as { port: number }).port;
    const viewer = await invite('Vic', 'viewer');
    // Node's own WebSocket (undici) takes headers: the member's key as a cookie.
    const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, {
      headers: { cookie: viewer.headers.cookie },
    } as unknown as string[]);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    await until(() => log.state.members[viewer.id]?.online === 1);
    const closed = new Promise<number>((resolve) =>
      ws.addEventListener('close', (e) => resolve(e.code), { once: true }),
    );
    await app.inject({ method: 'DELETE', url: `/v1/members/${viewer.id}`, headers: owner });
    expect(await closed).toBe(4401);
    expect(log.state.members[viewer.id]?.status).toBe('removed');
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: viewer.headers })).statusCode).toBe(
      401,
    );
  });
});
