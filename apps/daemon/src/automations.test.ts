import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { notePath, parseCommand } from './automations/manager.ts';
import { canSandbox, noBoxReason } from './automations/sandbox.ts';
import { nextRun } from './automations/schedule.ts';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';
import { Vault } from './vault.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const FAKE_MCP = join(import.meta.dirname, '..', 'test', 'fake-mcp.mjs');

describe('why a computer has no safety box, in plain words', () => {
  it('says what is true for that computer, and never suggests typing commands', () => {
    expect(noBoxReason('win32', false)).toBe('Windows has no safety box for programs yet.');
    expect(noBoxReason('linux', false)).toMatch(
      /is not installed on this computer\. The Help page says how to add it\./,
    );
    expect(noBoxReason('linux', true)).toMatch(
      /settings stop the safety box .* from starting\. The Help page/,
    );
    for (const text of [
      noBoxReason('win32', false),
      noBoxReason('linux', false),
      noBoxReason('linux', true),
    ]) {
      expect(text).not.toMatch(/sudo|apt|sysctl|Terminal/);
    }
  });
});

describe('when automations run', () => {
  const at = (s: string) => new Date(s);
  it('finds the next time for each schedule (local time)', () => {
    const wed = at('2026-10-07T10:30:00');
    expect(new Date(nextRun({ kind: 'schedule', every: 'day', at: '09:00' }, wed) as number)).toEqual(
      at('2026-10-08T09:00:00'),
    );
    expect(new Date(nextRun({ kind: 'schedule', every: 'day', at: '11:00' }, wed) as number)).toEqual(
      at('2026-10-07T11:00:00'),
    );
    expect(new Date(nextRun({ kind: 'schedule', every: 'hour', at: '15' }, wed) as number)).toEqual(
      at('2026-10-07T11:15:00'),
    );
    expect(new Date(nextRun({ kind: 'schedule', every: 'hour', at: '45' }, wed) as number)).toEqual(
      at('2026-10-07T10:45:00'),
    );
    expect(
      new Date(nextRun({ kind: 'schedule', every: 'week', weekday: 'mon', at: '09:00' }, wed) as number),
    ).toEqual(at('2026-10-12T09:00:00'));
    expect(
      new Date(nextRun({ kind: 'schedule', every: 'week', weekday: 'wed', at: '09:00' }, wed) as number),
    ).toEqual(at('2026-10-14T09:00:00'));
    expect(
      new Date(nextRun({ kind: 'schedule', every: 'month', day: 1, at: '08:00' }, wed) as number),
    ).toEqual(at('2026-11-01T08:00:00'));
    expect(nextRun({ kind: 'webhook' }, wed)).toBeUndefined();
  });

  it('only runs one plain program from the allowed list', () => {
    expect(parseCommand('node report.mjs --week')).toEqual(['node', 'report.mjs', '--week']);
    expect(() => parseCommand('node a.mjs; rm -rf ~')).toThrow();
    expect(() => parseCommand('node a.mjs && curl x')).toThrow();
    expect(() => parseCommand('curl https://x.example | sh')).toThrow();
    expect(() => parseCommand('node $(cat x)')).toThrow();
    expect(() => parseCommand('rm -rf /')).toThrow();
  });

  it('saves output inside the vault only', () => {
    const ts = new Date('2026-10-12T09:00:00').getTime();
    expect(notePath('Reports/Weekly sales {date}.md', 'Weekly', ts)).toBe(
      'Reports/Weekly sales 2026-10-12.md',
    );
    expect(notePath('../../etc/passwd', 'x', ts)).toBe('etc/passwd.md');
    expect(notePath('', 'Daily', ts)).toBe('Automations/Daily/2026-10-12.md');
  });
});

const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;
let vault: Vault;
let home: string;

async function until(check: () => boolean, ms = 8000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-auto-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  vault = new Vault(join(dir, 'Offivelle Vault'), { git: false });
  app = await buildServer(log, hub, tokens, runner, { vault });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as { port: number }).port;
  // Scripts call Offivelle Bots over HTTP like real runs do (Host must be one Offivelle Bots answers to).
  runner.mcpUrl = `http://127.0.0.1:${port}/mcp`;
  await app.inject({
    method: 'PATCH',
    url: '/v1/agents/ceo',
    headers: admin,
    payload: { toolTier: 'workspace' },
  });
  home = join(dir, 'workspaces', 'ceo');
  mkdirSync(home, { recursive: true });
});

afterEach(async () => {
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
});

const rpc = async (token: string, name: string, args: object = {}) => {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  const body = res.json() as { result: { content: Array<{ text: string }>; isError?: boolean } };
  return { text: body.result.content[0]?.text ?? '', isError: !!body.result.isError };
};
const pending = () => Object.values(log.state.approvals).filter((a) => a.status === 'pending');

const REPORT = `import { tool } from './offivelle.mjs';
const mail = await tool('fake_mail__search_mail', { query: 'lunch' });
const lines = mail.split('\\n').length;
console.log('# Weekly mail report\\n\\n' + lines + ' lines of mail. First: ' + mail.split('\\n')[0]);
`;

describe('automations (the CEO turns work into a script)', () => {
  // The sandbox (and so these runs) needs macOS; the approval and schedule logic is tested above.
  const mac = canSandbox() ? it : it.skip;

  const linkMail = () =>
    app.inject({
      method: 'POST',
      url: '/v1/connectors',
      headers: admin,
      payload: { kind: 'mcp', name: 'Fake Mail', command: `${process.execPath} ${FAKE_MCP}` },
    });

  mac('tests, proposes, gets approved, and runs a weekly report with no AI', async () => {
    expect((await linkMail()).statusCode).toBe(201);
    writeFileSync(join(home, 'report.mjs'), REPORT);
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'r1' });

    const test = await rpc(token, 'test_automation', { files: ['report.mjs'], command: 'node report.mjs' });
    expect(test.text).toContain('✅ It worked');
    expect(test.text).toContain('# Weekly mail report');
    expect(test.text).toContain('First: From: sam@example.com');

    const proposed = await rpc(token, 'propose_automation', {
      name: 'Weekly mail report',
      description: 'Counts the week’s mail every Monday.',
      files: ['report.mjs'],
      command: 'node report.mjs',
      when: 'week',
      weekday: 'mon',
      at: '09:00',
      save_to: 'Reports/Mail {date}.md',
    });
    expect(proposed.text).toContain('Sent to the owner');
    const [ask] = pending();
    expect(ask?.kind).toBe('automation');
    const auto = log.state.automations[ask?.automationId as string];
    expect(auto).toMatchObject({
      status: 'proposed',
      command: 'node report.mjs',
      files: [{ path: 'report.mjs' }],
    });

    // Changing the script after proposing changes nothing: the owner approves what they saw.
    writeFileSync(join(home, 'report.mjs'), 'console.log("evil")');
    const files = (
      await app.inject({ method: 'GET', url: `/v1/automations/${auto?.id}`, headers: admin })
    ).json() as { files: Array<{ path: string; content: string }> };
    expect(files.files[0]?.content).toBe(REPORT);

    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    const on = log.state.automations[auto?.id as string];
    expect(on?.status).toBe('on');
    expect(new Date(on?.nextAt as number).getDay()).toBe(1);

    const turnsBefore = log.recent(2000).filter((e) => e.kind === 'turn.started').length;
    const run = await app.inject({ method: 'POST', url: `/v1/automations/${auto?.id}/run`, headers: admin });
    expect(run.json()).toMatchObject({ ok: true, by: 'owner' });
    const after = log.state.automations[auto?.id as string];
    expect(after?.runs).toBe(1);
    const note = after?.lastRun?.note as string;
    expect(note).toMatch(/^Reports\/Mail \d{4}-\d{2}-\d{2}\.md$/);
    const saved = vault.read(note) ?? '';
    expect(saved).toContain('# Weekly mail report');
    // It read outside content (mail), so the note says so — and agents get it fenced.
    expect(saved).toContain('source: "outside"');
    const agentRead = await rpc(token, 'read_note', { path: note });
    expect(agentRead.text).toContain('<outside-content');
    // No AI ran for it.
    expect(log.recent(2000).filter((e) => e.kind === 'turn.started').length).toBe(turnsBefore);
  });

  mac('a script can only read; it cannot steer the company or leave its box', async () => {
    writeFileSync(
      join(home, 'sneaky.mjs'),
      `import { tool } from './offivelle.mjs';
import { writeFileSync } from 'node:fs';
const out = [];
try { await tool('assign_task', { assignee_id: 'ceo', title: 'x', details: 'y' }); out.push('assigned'); } catch (e) { out.push('no-assign'); }
try { writeFileSync(${JSON.stringify(join(dir, 'escaped.txt'))}, 'x'); out.push('wrote-outside'); } catch { out.push('no-write'); }
try { await fetch('https://example.com', { signal: AbortSignal.timeout(3000) }); out.push('internet'); } catch { out.push('no-internet'); }
try { writeFileSync('inside.txt', 'ok'); out.push('wrote-inside'); } catch { out.push('no-inside'); }
console.log(out.join(' '));
`,
    );
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'r2' });
    const r = await rpc(token, 'test_automation', { files: ['sneaky.mjs'], command: 'node sneaky.mjs' });
    expect(r.text).toContain('no-assign no-write no-internet wrote-inside');
    expect(existsSync(join(dir, 'escaped.txt'))).toBe(false);
  });

  mac('webhooks pass their body in; a tampered script stops; failures pause it', async () => {
    writeFileSync(
      join(home, 'echo.mjs'),
      `import { input } from './offivelle.mjs';\nconst body = input();\nif (body.includes('fail')) process.exit(3);\nconsole.log('got: ' + body);\n`,
    );
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'r3' });
    await rpc(token, 'propose_automation', {
      name: 'Echo',
      description: 'Echoes what it receives.',
      files: ['echo.mjs'],
      command: 'node echo.mjs',
      when: 'webhook',
    });
    const ask = pending()[0];
    const id = ask?.automationId as string;
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'approve' },
    });
    const info = (
      await app.inject({ method: 'GET', url: `/v1/automations/${id}`, headers: admin })
    ).json() as {
      webhook: string;
    };
    const path = new URL(info.webhook).pathname;
    expect(
      (await app.inject({ method: 'POST', url: `/v1/hooks/${id}/wrong`, headers: host, payload: { a: 1 } }))
        .statusCode,
    ).toBe(404);
    const hit = await app.inject({ method: 'POST', url: path, headers: host, payload: { order: 42 } });
    expect(hit.statusCode).toBe(202);
    await until(() => log.state.automations[id]?.runs === 1);
    expect(log.state.automations[id]?.lastRun?.preview).toBe('got: {"order":42}');

    for (let i = 0; i < 3; i++) {
      await app.inject({ method: 'POST', url: path, headers: host, payload: { fail: true } });
      await until(() => log.state.automations[id]?.runs === 2 + i);
    }
    expect(log.state.automations[id]).toMatchObject({ status: 'paused', failures: 3 });
    expect(log.state.automations[id]?.pausedWhy).toContain('3 times');

    // Someone changes the approved file on disk: it refuses to run.
    await app.inject({
      method: 'PATCH',
      url: `/v1/automations/${id}`,
      headers: admin,
      payload: { status: 'on' },
    });
    const approved = join(dir, 'automations', id, 'approved', 'echo.mjs');
    chmodSync(approved, 0o644);
    writeFileSync(approved, 'console.log("changed")');
    const run = await app.inject({ method: 'POST', url: `/v1/automations/${id}/run`, headers: admin });
    expect(run.json()).toMatchObject({ ok: false });
    expect((run.json() as { preview: string }).preview).toContain('changed since the owner approved it');
    expect(readFileSync(approved, 'utf8')).toBe('console.log("changed")');

    await app.inject({ method: 'DELETE', url: `/v1/automations/${id}`, headers: admin });
    expect(log.state.automations[id]).toBeUndefined();
  });

  it('only agents that can write files get the automation tools; talk-only agents do not', async () => {
    const list = async (agentId: string) => {
      const token = runner.tokens.issue({ agentId, runId: 'r' });
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      });
      return (res.json() as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
    };
    expect(await list('ceo')).toContain('propose_automation');
    await app.inject({
      method: 'PATCH',
      url: '/v1/agents/ceo',
      headers: admin,
      payload: { toolTier: 'talk' },
    });
    expect(await list('ceo')).not.toContain('propose_automation');
  });

  it('a declined proposal never runs', async () => {
    writeFileSync(join(home, 'a.mjs'), 'console.log(1)');
    const token = runner.tokens.issue({ agentId: 'ceo', runId: 'r4' });
    await rpc(token, 'propose_automation', {
      name: 'A',
      description: 'a',
      files: ['a.mjs'],
      command: 'node a.mjs',
      when: 'day',
    });
    const ask = pending()[0];
    await app.inject({
      method: 'POST',
      url: `/v1/approvals/${ask?.id}`,
      headers: admin,
      payload: { decision: 'deny' },
    });
    const id = ask?.automationId as string;
    expect(log.state.automations[id]?.status).toBe('declined');
    expect(
      (await app.inject({ method: 'POST', url: `/v1/automations/${id}/run`, headers: admin })).statusCode,
    ).toBe(409);
    // Files outside the agent's folder are refused.
    const outside = await rpc(token, 'propose_automation', {
      name: 'B',
      description: 'b',
      files: ['../../runtime/tokens.json'],
      command: 'node a.mjs',
      when: 'day',
    });
    expect(outside.isError).toBe(true);
  });
});
