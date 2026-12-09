import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Approval } from '@offivelle/protocol';
import { here } from '@offivelle/runtime';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedCompany } from './company.ts';
import { Devices } from './devices.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import type { Actor } from './members.ts';
import type { Note, Push } from './push.ts';
import { AgentRunner } from './runner.ts';
import { allowHost } from './security.ts';
import { buildServer } from './server.ts';

/**
 * Safety for answers given away from the Mac: approvals tied to the exact action, phone answers
 * that expire, high-risk requests that wait for the Mac, a limit on how often an agent may ask,
 * signed-in phones the owner can see and sign out, and a harmless test request.
 */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');

async function until(check: () => boolean, tries = 400) {
  for (let i = 0; !check(); i++) {
    if (i > tries) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-phone-safety-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  app = await buildServer(log, hub, tokens, runner);
});

afterEach(async () => {
  vi.useRealTimers();
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = async (agentId: string, name: string, args: object) => {
  const token = runner.tokens.issue({ agentId, runId: `r-${agentId}` });
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { ...host, authorization: `Bearer ${token}` },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  const body = res.json() as { result: { content: Array<{ text: string }>; isError?: boolean } };
  return { text: body.result.content[0]?.text ?? '', isError: !!body.result.isError };
};

/** The CEO asks to hire someone: a request that waits for the owner. */
const askToHire = async (name = 'Hana') => {
  await call('ceo', 'hire', { name, department_id: 'sales', position_id: 'sdr', reason: 'growth' });
  return Object.values(log.state.approvals).find((a) => a.hire?.name === name) as Approval;
};

const decide = (id: string, payload: object, headers: Record<string, string> = admin) =>
  app.inject({ method: 'POST', url: `/v1/approvals/${id}`, headers, payload });

describe('an approval is tied to the exact action', () => {
  it('carries a fingerprint, and an answer for an older version is refused', async () => {
    const ask = await askToHire();
    expect(ask.fingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(ask.highRisk).toBeUndefined();
    const seen = ask.fingerprint as string;

    // The request is replaced after the owner looked at it (another person to hire, same id).
    const replaced = { ...ask, hire: { ...(ask.hire as NonNullable<Approval['hire']>), name: 'Mallory' } };
    hub.publish(
      log.append({
        source: 'daemon',
        kind: 'approval.created',
        agentId: 'ceo',
        data: { approval: replaced },
      }),
    );
    const refused = await decide(ask.id, { decision: 'approve', fingerprint: seen });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: 'This request changed — look again.' });
    expect(log.state.agents.mallory).toBeUndefined();
    // It is shown again with a new code, still waiting.
    const now = log.state.approvals[ask.id] as Approval;
    expect(now.status).toBe('pending');
    expect(now.fingerprint).not.toBe(seen);

    // Old code again: still refused. The new code: approved.
    expect((await decide(ask.id, { decision: 'approve', fingerprint: seen })).statusCode).toBe(409);
    const ok = await decide(ask.id, { decision: 'approve', fingerprint: now.fingerprint });
    expect(ok.json()).toMatchObject({ status: 'approved', outcome: 'mallory' });
  });

  it('still takes answers that carry no fingerprint (older windows, the CLI)', async () => {
    const ask = await askToHire();
    expect((await decide(ask.id, { decision: 'deny' })).json()).toMatchObject({ status: 'denied' });
  });
});

/** Notifications to one phone, kept here instead of sent. */
const fakePush = (notes: Note[]) =>
  ({
    devices: 1,
    publicKey: 'key',
    notify: async (n: Note) => {
      notes.push(n);
      return 1;
    },
  }) as unknown as Push;

describe('phone answers expire', () => {
  it('a notification button answers only its own request, once, and can’t approve after 12 hours', async () => {
    const notes: Note[] = [];
    await app.close();
    app = await buildServer(log, hub, tokens, runner, { push: fakePush(notes) });
    const ana = await askToHire('Ana');
    const ben = await askToHire('Ben');
    const cardOf = (id: string) => notes.find((n) => n.approvalId === id)?.card as string;
    expect(cardOf(ana.id)).toMatch(/^[\w-]{16}$/);
    expect(cardOf(ana.id)).not.toBe(cardOf(ben.id));

    // Ana's card can't answer Ben's request, and a made-up card answers nothing.
    expect((await decide(ben.id, { decision: 'approve', card: cardOf(ana.id) })).statusCode).toBe(404);
    expect((await decide(ana.id, { decision: 'approve', card: 'AAAAAAAAAAAAAAAA' })).statusCode).toBe(404);

    // 13 hours later: Approve is refused and the request keeps waiting for the Mac. Decline works.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 13 * 3600_000);
    const late = await decide(ana.id, { decision: 'approve', card: cardOf(ana.id) });
    expect(late.statusCode).toBe(410);
    expect((late.json() as { error: string }).error).toContain('more than 12 hours old');
    expect(log.state.approvals[ana.id]?.status).toBe('pending');
    expect(log.state.agents.ana).toBeUndefined();
    expect((await decide(ana.id, { decision: 'deny', card: cardOf(ana.id) })).json()).toMatchObject({
      status: 'denied',
    });
    // Used up: the same card again does nothing.
    expect((await decide(ana.id, { decision: 'approve', card: cardOf(ana.id) })).statusCode).toBe(409);

    // The owner can give phone buttons more time (a company setting).
    await app.inject({
      method: 'PATCH',
      url: '/v1/company',
      headers: admin,
      payload: { phoneApprovalHours: 24 },
    });
    expect(log.state.company.phoneApprovalHours).toBe(24);
    const ok = await decide(ben.id, { decision: 'approve', card: cardOf(ben.id) });
    expect(ok.json()).toMatchObject({ status: 'approved', outcome: 'ben' });
  });

  it('the Mac can always decide, however old the request is', async () => {
    const ask = await askToHire();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 5 * 86_400_000);
    expect(
      (await decide(ask.id, { decision: 'approve', fingerprint: ask.fingerprint })).json(),
    ).toMatchObject({
      status: 'approved',
    });
  });
});

describe('signed-in phones and browsers', () => {
  const phoneHost = 'studio.tail1234.ts.net';
  const iPhone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
  let devices: Devices;
  beforeEach(async () => {
    allowHost(phoneHost, true);
    devices = new Devices();
    await app.close();
    app = await buildServer(log, hub, tokens, runner, { devices });
  });
  const cookieOf = (res: { headers: Record<string, unknown> }, name: string) => {
    const raw = res.headers['set-cookie'];
    const all = (Array.isArray(raw) ? raw : [raw]).map(String);
    return all.find((c) => c.startsWith(`${name}=`))?.split(';')[0];
  };
  const fromPhone = (cookie: string) => ({ host: phoneHost, cookie, 'user-agent': iPhone });

  it('a QR code signs in one phone, once; it is listed and can be signed out at once', async () => {
    const code = devices.pairingCode();
    expect(devices.pairingCode()).toBe(code); // the same QR code until it is used
    const paired = await app.inject({
      method: 'GET',
      url: `/v1/auth/pair?code=${code}`,
      headers: { host: phoneHost, 'user-agent': iPhone },
    });
    expect(paired.statusCode).toBe(204);
    const key = cookieOf(paired, 'mw_device') as string;
    expect(key).toMatch(/^mw_device=/);
    // Used up: the same code signs in nobody else.
    const again = await app.inject({
      method: 'GET',
      url: `/v1/auth/pair?code=${code}`,
      headers: { host: phoneHost },
    });
    expect(again.statusCode).toBe(401);
    expect(devices.pairingCode()).not.toBe(code);

    // The Mac hears about it.
    const notice = log.recent(20).find((e) => e.kind === 'alert' && e.data?.notice === 'device');
    expect(notice?.text).toBe(
      'New sign-in: iPhone · Safari (Tailscale). Not you? Sign it out in Settings → Phone.',
    );

    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: fromPhone(key) })).statusCode).toBe(
      200,
    );
    const me = (await app.inject({ method: 'GET', url: '/v1/me', headers: fromPhone(key) })).json() as Actor;
    expect(me).toMatchObject({ role: 'owner', device: { name: 'iPhone · Safari', via: 'tailscale' } });
    const list = (await app.inject({ method: 'GET', url: '/v1/devices', headers: admin })).json() as {
      devices: Array<{ id: string; name: string; via: string }>;
    };
    expect(list.devices).toEqual([expect.objectContaining({ name: 'iPhone · Safari', via: 'tailscale' })]);

    // A phone can't loosen phone safety; the Mac can.
    const loosen = { method: 'PATCH' as const, url: '/v1/company', payload: { phoneApprovalHours: 72 } };
    expect((await app.inject({ ...loosen, headers: fromPhone(key) })).statusCode).toBe(403);
    expect((await app.inject({ ...loosen, headers: admin })).statusCode).toBe(204);
    const telegramShows = await app.inject({
      method: 'PATCH',
      url: '/v1/connectors/telegram',
      headers: fromPhone(key),
      payload: { shows: 'full' },
    });
    expect(telegramShows.statusCode).toBe(403);

    const id = list.devices[0]?.id as string;
    const out = await app.inject({ method: 'POST', url: `/v1/devices/${id}/sign-out`, headers: admin });
    expect(out.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: fromPhone(key) })).statusCode).toBe(
      401,
    );
    expect(log.recent(5).some((e) => e.text === 'Signed out iPhone · Safari')).toBe(true);
  });

  it('a phone holding the Mac’s main key gets its own key — until “Sign out all other devices”', async () => {
    const old = `mw_admin=${tokens.admin}`;
    const first = await app.inject({ method: 'GET', url: '/v1/state', headers: fromPhone(old) });
    expect(first.statusCode).toBe(200);
    const key = cookieOf(first, 'mw_device') as string;
    expect(key).toMatch(/^mw_device=/);
    expect(cookieOf(first, 'mw_admin')).toBe('mw_admin='); // the main key is taken off the phone
    expect(devices.list()).toEqual([expect.objectContaining({ legacy: true, via: 'tailscale' })]);
    // Other calls with the old cookie work, as a phone, without making more sign-ins.
    expect(
      (await app.inject({ method: 'GET', url: '/v1/devices', headers: fromPhone(old) })).statusCode,
    ).toBe(200);
    expect(devices.list()).toHaveLength(1);
    // A link with the main key, opened on a phone: its own key too, and the Mac is told.
    const link = await app.inject({
      method: 'GET',
      url: `/v1/auth/exchange?token=${tokens.admin}`,
      headers: { host: phoneHost, 'user-agent': iPhone },
    });
    expect(cookieOf(link, 'mw_device')).toMatch(/^mw_device=/);
    expect(cookieOf(link, 'mw_admin')).toBe('mw_admin=');
    expect(devices.list()).toHaveLength(2);
    // On the Mac the same link still gives the Mac its cookie.
    const mac = await app.inject({
      method: 'GET',
      url: `/v1/auth/exchange?token=${tokens.admin}`,
      headers: host,
    });
    expect(cookieOf(mac, 'mw_admin')).toBe(`mw_admin=${tokens.admin}`);

    const all = await app.inject({ method: 'POST', url: '/v1/devices/sign-out-all', headers: admin });
    expect(all.json()).toEqual({ signedOut: 2 });
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: fromPhone(key) })).statusCode).toBe(
      401,
    );
    // The old cookie and the old link no longer sign a phone in; the Mac is not affected.
    const stale = await app.inject({ method: 'GET', url: '/v1/state', headers: fromPhone(old) });
    expect(stale.statusCode).toBe(401);
    expect(cookieOf(stale, 'mw_admin')).toBe('mw_admin=');
    const oldLink = await app.inject({
      method: 'GET',
      url: `/v1/auth/exchange?token=${tokens.admin}`,
      headers: { host: phoneHost },
    });
    expect(oldLink.statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: admin })).statusCode).toBe(200);
    // A new QR code still works.
    const fresh = await app.inject({
      method: 'GET',
      url: `/v1/auth/pair?code=${devices.pairingCode()}`,
      headers: { host: phoneHost },
    });
    expect(fresh.statusCode).toBe(204);
  });

  it('on your own server (no Mac) a link with the main key works as before', async () => {
    process.env.OFFIVELLE_ALLOWED_HOSTS = phoneHost;
    try {
      await app.close();
      app = await buildServer(log, hub, tokens, runner, { devices });
      const link = await app.inject({
        method: 'GET',
        url: `/v1/auth/exchange?token=${tokens.admin}`,
        headers: { host: phoneHost },
      });
      expect(cookieOf(link, 'mw_admin')).toBe(`mw_admin=${tokens.admin}`);
      expect(devices.list()).toHaveLength(0);
    } finally {
      delete process.env.OFFIVELLE_ALLOWED_HOSTS;
    }
  });

  it('signs an invited person out everywhere; they come back with a new link', async () => {
    const invited = (
      await app.inject({
        method: 'POST',
        url: '/v1/members',
        headers: admin,
        payload: { name: 'Sara', role: 'manager' },
      })
    ).json() as { member: { id: string }; link: string };
    const url = new URL(invited.link);
    const joined = await app.inject({ method: 'GET', url: url.pathname + url.search, headers: host });
    const key = cookieOf(joined, 'mw_member') as string;
    const asSara = { ...host, cookie: key };
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: asSara })).statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/v1/devices', headers: admin })).json() as {
      members: Array<{ id: string; name: string }>;
    };
    expect(list.members).toEqual([expect.objectContaining({ name: 'Sara', role: 'manager' })]);
    const out = await app.inject({
      method: 'POST',
      url: `/v1/members/${invited.member.id}/sign-out`,
      headers: admin,
    });
    expect(out.json()).toMatchObject({ status: 'invited' });
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: asSara })).statusCode).toBe(401);
  });
});

describe('high-risk requests approved on the phone wait for the Mac', () => {
  const phoneHost = 'studio.tail1234.ts.net';
  let phone: Record<string, string>;
  let notes: Note[];
  beforeEach(async () => {
    allowHost(phoneHost, true);
    const devices = new Devices();
    notes = [];
    await app.close();
    app = await buildServer(log, hub, tokens, runner, { devices, push: fakePush(notes) });
    phone = { host: phoneHost, cookie: `mw_device=${devices.signIn('iPhone Safari/1', 'tailscale').token}` };
  });
  /** The CEO's run wants to run a command; the policy check waits for the owner. */
  const hook = (command: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/runs/hook',
      headers: {
        ...host,
        authorization: `Bearer ${runner.tokens.issue({ agentId: 'ceo', runId: 'r-risk', cwd: join(dir, 'workspaces', 'ceo') })}`,
      },
      payload: { tool_name: 'Bash', tool_input: { command } },
    });
  const waitingTool = async () => {
    await until(() =>
      Object.values(log.state.approvals).some((a) => a.kind === 'tool' && a.status === 'pending'),
    );
    return Object.values(log.state.approvals).find(
      (a) => a.kind === 'tool' && a.status === 'pending',
    ) as Approval;
  };
  const verdict = async (res: Promise<{ json: () => unknown }>) =>
    ((await res).json() as { hookSpecificOutput?: { permissionDecision: string } }).hookSpecificOutput
      ?.permissionDecision;

  it('pushing code, approved on the phone, runs only once the Mac confirms', async () => {
    const waiting = hook('git push origin main');
    const ask = await waitingTool();
    expect(ask.highRisk).toBe('pushes code');

    // On the phone's own app: approved there, but it keeps waiting.
    const first = await decide(ask.id, { decision: 'approve', fingerprint: ask.fingerprint }, phone);
    expect(first.json()).toMatchObject({ status: 'pending', phone: { via: 'web' } });
    expect(
      log.recent(5).some((e) => e.text?.startsWith(here('Approved on the phone — confirm it on the Mac'))),
    ).toBe(true);
    // A notification button can't finish it either.
    const card = notes.find((n) => n.approvalId === ask.id)?.card;
    expect((await decide(ask.id, { decision: 'approve', card }, phone)).json()).toMatchObject({
      status: 'pending',
    });

    // The Mac confirms: now it runs.
    const mac = await decide(ask.id, { decision: 'approve', fingerprint: ask.fingerprint });
    expect(mac.json()).toMatchObject({ status: 'approved', phone: { via: 'web' } });
    expect(await verdict(waiting)).toBe('allow');
  });

  it('if the request changes after the phone approved it, the phone’s OK no longer counts', async () => {
    const waiting = hook('git push origin main');
    const ask = await waitingTool();
    await decide(ask.id, { decision: 'approve', fingerprint: ask.fingerprint }, phone);
    const marked = log.state.approvals[ask.id] as Approval;
    expect(marked.phone).toBeDefined();
    // Something replaces the command (keeping the old code and the phone's OK).
    const tool = {
      ...(marked.tool as NonNullable<Approval['tool']>),
      summary: 'git push --force origin main',
    };
    hub.publish(
      log.append({
        source: 'daemon',
        kind: 'approval.created',
        agentId: 'ceo',
        data: { approval: { ...marked, tool } },
      }),
    );
    const refused = await decide(ask.id, { decision: 'approve', fingerprint: ask.fingerprint });
    expect(refused.statusCode).toBe(409);
    const now = log.state.approvals[ask.id] as Approval;
    expect(now.phone).toBeUndefined();
    expect(now.fingerprint).not.toBe(ask.fingerprint);
    // Declined on the Mac, after looking at it again.
    await decide(ask.id, { decision: 'deny', fingerprint: now.fingerprint });
    expect(await verdict(waiting)).toBe('deny');
  });

  it('declining from the phone works at once', async () => {
    const waiting = hook('rm -rf ~/Documents/old');
    const ask = await waitingTool();
    expect(ask.highRisk).toBe('deletes files');
    expect((await decide(ask.id, { decision: 'deny' }, phone)).json()).toMatchObject({ status: 'denied' });
    expect(await verdict(waiting)).toBe('deny');
  });

  it('everyday requests work from the phone as before; the owner can turn the Mac step off', async () => {
    const hire = await askToHire();
    expect((await decide(hire.id, { decision: 'approve' }, phone)).json()).toMatchObject({
      status: 'approved',
    });

    // Only on the Mac.
    const off = { method: 'PATCH' as const, url: '/v1/company', payload: { phoneConfirmHighRisk: false } };
    expect((await app.inject({ ...off, headers: phone })).statusCode).toBe(403);
    expect((await app.inject({ ...off, headers: admin })).statusCode).toBe(204);
    const waiting = hook('git push origin main');
    const ask = await waitingTool();
    expect((await decide(ask.id, { decision: 'approve' }, phone)).json()).toMatchObject({
      status: 'approved',
    });
    expect(await verdict(waiting)).toBe('allow');
  });

  it('“Approve all” on the phone leaves high-risk requests out', async () => {
    await askToHire('Ana');
    await askToHire('Ben');
    const waiting = hook('npm publish');
    const risky = await waitingTool();
    const all = await app.inject({
      method: 'POST',
      url: '/v1/approvals',
      headers: phone,
      payload: { decision: 'approve' },
    });
    expect((all.json() as Approval[]).map((a) => a.hire?.name)).toEqual(['Ana', 'Ben']);
    expect(log.state.approvals[risky.id]).toMatchObject({ status: 'pending' });
    expect(log.state.approvals[risky.id]?.phone).toBeUndefined();
    // On the Mac, "Approve all" is the owner looking at the list: it includes it.
    await app.inject({
      method: 'POST',
      url: '/v1/approvals',
      headers: admin,
      payload: { decision: 'approve' },
    });
    expect(await verdict(waiting)).toBe('allow');
  });
});

describe('the flood guard: an agent that asks too often is paused', () => {
  const hire = (name: string) =>
    call('ceo', 'hire', { name, department_id: 'sales', position_id: 'sdr', reason: 'growth' });
  const notices = () => log.since(0).filter((e) => e.kind === 'alert' && e.data?.notice === 'flood');

  it('past 5 waiting: paused, told why, the owner hears once; resumed only on the Mac', async () => {
    allowHost('studio.tail1234.ts.net', true);
    const devices = new Devices();
    await app.close();
    app = await buildServer(log, hub, tokens, runner, { devices });
    const phone = {
      host: 'studio.tail1234.ts.net',
      cookie: `mw_device=${devices.signIn('iPhone Safari/1', 'tailscale').token}`,
    };

    for (const name of ['Ana', 'Ben', 'Cy', 'Di', 'Ed']) expect((await hire(name)).isError).toBe(false);
    const sixth = await hire('Flo');
    expect(sixth.isError).toBe(true);
    expect(sixth.text).toContain('Paused: you asked the owner too often (5 requests were already waiting)');
    expect(log.state.agents.ceo?.held).toBe(
      "asked for the owner's OK too often (5 requests were already waiting)",
    );
    expect(Object.values(log.state.approvals)).toHaveLength(5);
    // The agent is told why, in its chat.
    expect(log.chat('ceo').some((m) => m.content.startsWith('⏸ You are paused because you asked'))).toBe(
      true,
    );

    // Asking again while paused: refused quietly — still one notice for the owner.
    const again = await hire('Gus');
    expect(again.text).toContain('You are paused, so this was not sent');
    expect(notices()).toHaveLength(1);
    expect(notices()[0]?.text).toContain('CEO is paused: they asked for your OK too often');

    // Its background work waits.
    const task = (
      await app.inject({
        method: 'POST',
        url: '/v1/tasks',
        headers: admin,
        payload: { assigneeId: 'ceo', title: 'Write the plan' },
      })
    ).json() as { id: string };
    await new Promise((r) => setTimeout(r, 150));
    expect(log.state.tasks[task.id]?.status).toBe('queued');

    // Not from the phone; on the Mac, after looking at what it asked.
    const resume = { method: 'PATCH' as const, url: '/v1/agents/ceo', payload: { held: '' } };
    expect((await app.inject({ ...resume, headers: phone })).statusCode).toBe(403);
    await app.inject({ method: 'POST', url: '/v1/approvals', headers: admin, payload: { decision: 'deny' } });
    expect((await app.inject({ ...resume, headers: admin })).statusCode).toBe(204);
    expect(log.state.agents.ceo?.held).toBe('');
    expect((await hire('Hal')).isError).toBe(false);
  });

  it('more than 10 in an hour pauses too; resuming starts the count again', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await hire(`Rep${i}`)).isError).toBe(false);
      const ask = Object.values(log.state.approvals).find((a) => a.status === 'pending') as Approval;
      await decide(ask.id, { decision: 'deny' });
    }
    const eleventh = await hire('Rep10');
    expect(eleventh.text).toContain('10 requests in the last hour');
    expect(log.state.agents.ceo?.held).toBeTruthy();
    await app.inject({ method: 'PATCH', url: '/v1/agents/ceo', headers: admin, payload: { held: '' } });
    expect((await hire('Rep11')).isError).toBe(false);
  });
});

describe('“Send me a test approval”', () => {
  it('goes to the phone like a real request; answering it does nothing', async () => {
    const notes: Note[] = [];
    await app.close();
    app = await buildServer(log, hub, tokens, runner, { push: fakePush(notes) });
    const send = async () =>
      (await app.inject({ method: 'POST', url: '/v1/phone/test-approval', headers: admin })).json() as {
        approval: Approval;
        telegram: boolean;
        push: number;
      };
    const first = await send();
    expect(first).toMatchObject({ telegram: false, push: 1, approval: { kind: 'test', status: 'pending' } });
    expect(notes.find((n) => n.approvalId === first.approval.id)?.title).toBe(
      'Test request from Offivelle Bots',
    );

    // One at a time: a new test closes the old one.
    const second = (await send()).approval;
    expect(log.state.approvals[first.approval.id]).toMatchObject({
      status: 'denied',
      note: 'Replaced by a new test',
    });

    // Approve on the notification: the answer arrives, and nothing else happens.
    const agents = Object.keys(log.state.agents).length;
    const card = notes.find((n) => n.approvalId === second.id)?.card;
    const answered = await decide(second.id, { decision: 'approve', card });
    expect(answered.json()).toMatchObject({
      status: 'approved',
      note: 'Test only — answered from a notification, nothing happened',
    });
    expect(log.recent(5).some((e) => e.text === 'Test request answered from a notification — it works')).toBe(
      true,
    );
    expect(Object.keys(log.state.agents)).toHaveLength(agents);
  });
});

describe('a phone can stop and answer, but only the Mac can open it up or change how it works', () => {
  const phoneHost = 'studio.tail1234.ts.net';
  let phone: Record<string, string>;
  beforeEach(async () => {
    allowHost(phoneHost, true);
    const devices = new Devices();
    await app.close();
    app = await buildServer(log, hub, tokens, runner, { devices });
    phone = { host: phoneHost, cookie: `mw_device=${devices.signIn('iPhone Safari/1', 'tailscale').token}` };
  });
  const send = (
    headers: Record<string, string>,
    method: 'POST' | 'PATCH' | 'PUT',
    url: string,
    payload = {},
  ) => app.inject({ method, url, headers, payload });

  it('refuses what opens the Mac up or loosens the company', async () => {
    const refused: Array<[method: 'POST' | 'PATCH' | 'PUT', url: string, body?: object]> = [
      ['POST', '/v1/terminals'],
      ['POST', '/v1/brains/keys', { provider: 'claude', key: 'x' }],
      ['POST', '/v1/members', { name: 'Sam', role: 'admin' }],
      ['POST', '/v1/backup'],
      ['PATCH', '/v1/company', { dailyBudgetUsd: 500 }],
      ['PATCH', '/v1/agents/ceo', { toolTier: 'full' }],
      ['POST', '/v1/agents', { role: 'Engineer' }],
      ['POST', '/v1/library/install', { planId: 'p' }],
      ['POST', '/v1/connectors', { catalogId: 'github' }],
      ['PUT', '/v1/phone', { wifi: true }],
      ['POST', '/v1/import/inspect', { local: 'openclaw' }],
    ];
    for (const [method, url, body] of refused) {
      const res = await send(phone, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect((res.json() as { error: string }).error).toContain(here('only be done on your Mac'));
    }
  });

  it('still lets the phone see, ask, stop and pause', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: phone })).statusCode).toBe(200);
    const chat = await send(phone, 'POST', '/v1/agents/ceo/chat', { text: 'How is it going?' });
    expect(chat.statusCode).not.toBe(403);
    expect((await send(phone, 'POST', '/v1/pause', { paused: true })).statusCode).not.toBe(403);
    expect((await send(phone, 'POST', '/v1/killswitch', { engaged: false })).statusCode).not.toBe(403);
  });

  it('the Mac itself is not limited', async () => {
    const res = await send(admin, 'PATCH', '/v1/company', { dailyBudgetUsd: 25 });
    expect(res.statusCode).not.toBe(403);
  });
});
