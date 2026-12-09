import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Checkpoints } from './checkpoints.ts';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner, VOICE_NOTE } from './runner.ts';
import { buildServer } from './server.ts';
import { Steps } from './steps.ts';
import { Vault } from './vault.ts';

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');

async function until(check: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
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
  dir = mkdtempSync(join(tmpdir(), 'offivelle-test-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  log = new EventLog(join(dir, 'world.db'));
  hub = new Hub();
  seedCompany(log, hub);
  runner = new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE], [process.execPath, FAKE_CODEX]);
  runner.steps = new Steps(':memory:');
  runner.checkpoints = new Checkpoints(join(dir, 'checkpoints'));
  app = await buildServer(log, hub, tokens, runner);
});

afterEach(async () => {
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  runner.steps?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('daemon API', () => {
  it('seeds the default departments, the company and the CEO once', () => {
    expect(Object.keys(log.state.departments).sort()).toEqual([
      'engineering',
      'executive',
      'marketing',
      'research',
      'sales',
    ]);
    expect(log.state.company).toMatchObject({ name: 'Offivelle Bots HQ', onboarded: false });
    expect(log.state.agents.ceo).toMatchObject({
      positionId: 'ceo',
      role: 'Chief Executive Officer',
      homeRoomId: 'ceo',
      deskSlotId: 'ceo-1',
      kind: 'managed',
    });
    const before = log.seq;
    seedCompany(log, hub);
    expect(log.seq).toBe(before);
  });

  it('guards hosts and tokens', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/state', headers: host })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/health', headers: { host: 'evil.example:7430' } }))
        .statusCode,
    ).toBe(403);
    const ingestAsAdmin = await app.inject({
      method: 'POST',
      url: '/v1/departments',
      headers: { ...host, authorization: `Bearer ${tokens.ingest}` },
      payload: { name: 'Legal' },
    });
    expect(ingestAsAdmin.statusCode).toBe(401);
  });

  it('opens a department with its own room west of the building', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/departments',
      headers: admin,
      payload: { name: 'Legal' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { department: { id: string }; room: { rect: { x: number } } };
    expect(body.department.id).toBe('legal');
    expect(body.room.rect.x).toBe(-12);
    expect(log.state.customRooms.legal).toBeDefined();
    expect(log.state.departments.legal?.roomId).toBe('legal');

    const again = await app.inject({
      method: 'POST',
      url: '/v1/departments',
      headers: admin,
      payload: { name: 'Legal' },
    });
    expect((again.json() as { department: { id: string } }).department.id).toBe('legal-2');
  });

  it('rejects bad input', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/departments',
      headers: admin,
      payload: { name: 'x' },
    });
    expect(res.statusCode).toBe(400);
  });

  const hire = (payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/v1/agents', headers: admin, payload });

  it('hires for a catalog position into the first free desk', async () => {
    const first = await hire({ name: 'Ava', departmentId: 'engineering', positionId: 'code-reviewer' });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ id: 'ava', deskSlotId: 'eng-1', roomId: 'engineering' });
    expect(log.state.agents.ava).toMatchObject({
      role: 'Code Reviewer',
      positionId: 'code-reviewer',
      kind: 'managed',
      provider: 'claude',
    });
    expect(
      (await hire({ name: 'Ava', departmentId: 'engineering', positionId: 'qa-engineer' })).json(),
    ).toMatchObject({
      id: 'ava-2',
      deskSlotId: 'eng-2',
    });
  });

  it('opens a catalog department on first hire, with its own room', async () => {
    const res = await hire({ name: 'Hana', departmentId: 'hr', positionId: 'recruiter' });
    expect(res.statusCode).toBe(201);
    expect(log.state.departments.hr).toMatchObject({ name: 'HR & People', roomId: 'hr' });
    expect(log.state.customRooms.hr?.departmentId).toBe('hr');
    expect(res.json()).toEqual({ id: 'hana', deskSlotId: 'hr-1', roomId: 'hr' });
  });

  it('builds an overflow room when a department is full', async () => {
    for (const n of ['a', 'b', 'c', 'd', 'e', 'f'])
      await hire({ name: n, departmentId: 'finance', positionId: 'accountant' });
    const seventh = await hire({ name: 'g', departmentId: 'finance', positionId: 'bookkeeper' });
    expect(seventh.statusCode).toBe(201);
    expect(seventh.json()).toMatchObject({ roomId: 'finance-2' });
    expect(log.state.customRooms['finance-2']).toMatchObject({
      name: 'Finance & Accounting 2',
      departmentId: 'finance',
    });
  });

  it('keeps exactly one CEO and gives other executives an executive room', async () => {
    expect((await hire({ name: 'Boss', departmentId: 'executive', positionId: 'ceo' })).statusCode).toBe(409);
    const coo = await hire({ name: 'Omar', departmentId: 'executive', positionId: 'coo' });
    expect(coo.statusCode).toBe(201);
    expect(coo.json()).toMatchObject({ roomId: 'executive-2' });
  });

  it('rejects unknown departments and mismatched positions', async () => {
    expect((await hire({ name: 'Zed', departmentId: 'nope', role: 'x' })).statusCode).toBe(404);
    expect((await hire({ name: 'Zed', departmentId: 'hr', positionId: 'cfo' })).statusCode).toBe(400);
    expect((await hire({ name: 'Zed', departmentId: 'hr' })).statusCode).toBe(400);
  });

  it('hires into custom departments with a free-text role', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/departments',
      headers: admin,
      payload: { name: 'Kitchen' },
    });
    const res = await hire({ name: 'Chef', departmentId: 'kitchen', role: 'Menu planner' });
    expect(res.statusCode).toBe(201);
    expect(log.state.agents.chef?.role).toBe('Menu planner');
  });

  it('renames agents, sets the CEO style and updates the company', async () => {
    const rename = await app.inject({
      method: 'PATCH',
      url: '/v1/agents/ceo',
      headers: admin,
      payload: { name: 'Nora', style: 'coach' },
    });
    expect(rename.statusCode).toBe(204);
    expect(log.state.agents.ceo).toMatchObject({ name: 'Nora', style: 'coach' });
    const company = await app.inject({
      method: 'PATCH',
      url: '/v1/company',
      headers: admin,
      payload: { name: 'Acme Studio', mission: 'We design websites.', onboarded: true },
    });
    expect(company.statusCode).toBe(204);
    expect(log.state.company).toEqual({
      name: 'Acme Studio',
      mission: 'We design websites.',
      onboarded: true,
    });
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/v1/agents/nobody',
          headers: admin,
          payload: { name: 'x' },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('ingests Builder hook events', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/ingest/claude-hook',
      headers: { ...host, authorization: `Bearer ${tokens.ingest}` },
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/x/a.ts' } },
    });
    expect(res.json()).toEqual({});
    expect(log.state.agents.builder?.activity).toBe('read');
  });

  describe('talking to agents', () => {
    const say = (id: string, content: string) =>
      app.inject({ method: 'POST', url: `/v1/agents/${id}/chat`, headers: admin, payload: { content } });
    const chat = async (id: string) =>
      (await app.inject({ method: 'GET', url: `/v1/agents/${id}/chat`, headers: admin })).json() as {
        messages: Array<{ from: string; content: string }>;
        busy: boolean;
      };

    it('passes the agent settings (model, effort, abilities) to Claude', async () => {
      const patch = await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { model: 'opus', effort: 'high', toolTier: 'workspace' },
      });
      expect(patch.statusCode).toBe(204);
      await say('ceo', 'hi');
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      expect(log.chat('ceo').at(-1)?.content).toBe(
        'You said: hi [model=opus effort=high tools=Read,Grep,Glob,WebSearch,WebFetch,TodoWrite,TaskCreate,TaskUpdate,TaskList,TaskGet,Write,Edit]',
      );
    });

    it('saves attachments in the agent inbox and points Claude at them', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
      const res = await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: {
          content: 'what is this?',
          attachments: [{ name: 'shot.png', mime: 'image/png', data: png }],
        },
      });
      expect(res.statusCode).toBe(202);
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const [owner, reply] = log.chat('ceo');
      const path = owner?.attachments?.[0]?.path ?? '';
      expect(path).toMatch(/^inbox\/\d+-shot\.png$/);
      expect(reply?.content).toContain(path);
      const file = await app.inject({
        method: 'GET',
        url: `/v1/agents/ceo/files/${path.slice(6)}`,
        headers: admin,
      });
      expect(file.statusCode).toBe(200);
      expect(file.headers['content-type']).toBe('image/png');
      expect(
        (await app.inject({ method: 'GET', url: '/v1/agents/ceo/files/..%2Fsecret', headers: admin }))
          .statusCode,
      ).toBe(404);
    });

    it('tells the agent when it was spoken to out loud (and keeps the chat as said)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'what is next?', voice: true },
      });
      expect(res.statusCode).toBe(202);
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const [owner, reply] = log.chat('ceo');
      expect(owner?.content).toBe('what is next?');
      expect(reply?.content).toContain(`what is next?\n\n${VOICE_NOTE}`);
    });

    it('in a voice conversation, the next turn is started ahead and takes over the words', async () => {
      const voice = (on: boolean) =>
        app.inject({ method: 'POST', url: '/v1/agents/ceo/voice', headers: admin, payload: { on } });
      expect((await voice(true)).statusCode).toBe(204);
      expect(runner.hasReady('ceo')).toBe(true);
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'hello out loud', voice: true },
      });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const reply = log.chat('ceo').find((m) => m.from === 'agent');
      expect(reply?.content).toContain('You said: hello out loud');
      expect(reply?.content).toMatch(/\[.*ready.*\]$/);
      // Ready again for the next thing said, on the same conversation.
      await until(() => runner.hasReady('ceo'));
      await say('ceo', 'and typed');
      await until(() => log.chat('ceo').filter((m) => m.from === 'agent').length === 2);
      expect(log.chat('ceo').at(-1)?.content).toMatch(/^You said: and typed \(resumed\) \[.*ready/);
      // Closing the conversation closes the waiting process; a stranger can't open one.
      await until(() => runner.hasReady('ceo'));
      expect((await voice(false)).statusCode).toBe(204);
      expect(runner.hasReady('ceo')).toBe(false);
      expect(
        (await app.inject({ method: 'POST', url: '/v1/agents/ceo/voice', payload: { on: true } })).statusCode,
      ).not.toBe(204);
    });

    it('a task turn drops the process waiting for the owner (the conversation moved on)', async () => {
      runner.voice('ceo', true);
      expect(runner.hasReady('ceo')).toBe(true);
      runner.notify('ceo', 'Sam', 'done with the draft');
      await until(() => !runner.hasReady('ceo'));
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const update = log.chat('ceo').find((m) => m.from === 'agent');
      expect(update?.content).not.toContain('ready');
      await until(() => runner.hasReady('ceo'));
      runner.voice('ceo', false);
    });

    it('starts a fresh conversation on reset', async () => {
      await say('ceo', 'one');
      await until(() => log.chat('ceo').length === 2);
      expect(
        (await app.inject({ method: 'POST', url: '/v1/agents/ceo/reset', headers: admin })).statusCode,
      ).toBe(204);
      expect(log.chat('ceo')).toEqual([]);
      await say('ceo', 'two');
      await until(() => log.chat('ceo').length === 2);
      expect(log.chat('ceo').at(-1)?.content).toBe('You said: two');
    });

    it('a conversation Claude Code no longer has starts fresh instead of failing', async () => {
      await say('ceo', 'one');
      await until(() => log.chat('ceo').length === 2);
      // The stand-in now answers like Claude Code without that conversation.
      writeFileSync(join(dir, 'workspaces', 'ceo', '.fake-claude-forgot'), '');
      await say('ceo', 'two');
      await until(() => log.chat('ceo').length === 4);
      expect(log.chat('ceo').at(-1)?.content).toBe('You said: two');
      expect(JSON.stringify(log.chat('ceo'))).not.toContain("couldn't finish");
    });

    it('runs the CEO on the CLI and records the conversation', async () => {
      const res = await say('ceo', 'hello');
      expect(res.statusCode).toBe(202);
      expect(res.json()).toEqual({ status: 'started' });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      // The answer arrives before the end of the turn: wait for that too, not for luck.
      await until(() => log.state.agents.ceo?.status === 'idle');
      const { messages } = await chat('ceo');
      expect(messages).toEqual([
        expect.objectContaining({ from: 'owner', content: 'hello' }),
        expect.objectContaining({ from: 'agent', content: 'You said: hello' }),
      ]);
      expect(log.state.agents.ceo?.status).toBe('idle');
      expect(log.state.quota?.status).toBe('allowed');
      expect(log.state.agents.ceo?.stats.costUsd).toBeCloseTo(0.001);
    });

    it('continues the same conversation on the next message', async () => {
      await say('ceo', 'one');
      await until(() => log.chat('ceo').length === 2);
      await say('ceo', 'two');
      await until(() => log.chat('ceo').length === 4);
      expect(log.chat('ceo').at(-1)?.content).toBe('You said: two (resumed)');
    });

    it('shows research as web activity in the world', async () => {
      await say('ceo', 'please research the market');
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const kinds = log
        .since(0)
        .filter((e) => e.agentId === 'ceo')
        .map((e) => `${e.kind}:${e.activity ?? ''}`);
      expect(kinds).toContain('tool.started:web');
      expect(kinds).toContain('tool.finished:web');
    });

    it('queues messages sent while the agent is busy', async () => {
      await say('ceo', 'first');
      expect((await say('ceo', 'second')).json()).toEqual({ status: 'queued' });
      await until(() => log.chat('ceo').filter((m) => m.from === 'agent').length === 2);
    });

    it('stops a run that would bill an API key instead of the subscription', async () => {
      await say('ceo', 'apikey please');
      await until(() => log.since(0).some((e) => e.kind === 'alert'));
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      expect(log.chat('ceo').at(-1)?.content).toContain("couldn't finish");
    });

    describe('on Codex', () => {
      const patch = (payload: object) =>
        app.inject({ method: 'PATCH', url: '/v1/agents/ceo', headers: admin, payload });
      const agentReply = async (n = 1) => {
        await until(() => log.chat('ceo').filter((m) => m.from === 'agent').length >= n);
        return log.chat('ceo').at(-1)?.content ?? '';
      };
      const lastFix = () => log.chat('ceo').at(-1)?.fix;

      it('switches brains with fresh model settings and keeps Claude model names valid', async () => {
        expect((await patch({ model: 'opus', effort: 'max' })).statusCode).toBe(204);
        expect((await patch({ provider: 'codex' })).statusCode).toBe(204);
        expect(log.state.agents.ceo).toMatchObject({
          provider: 'codex',
          model: 'default',
          effort: 'default',
        });
        expect((await patch({ model: 'gpt-6-sol', effort: 'ultra' })).statusCode).toBe(204);
        expect((await patch({ provider: 'claude', model: 'gpt-6-sol' })).statusCode).toBe(400);
        expect((await patch({ model: 'bad model!' })).statusCode).toBe(400);
      });

      it("keeps the agent's chosen voice, and back to one matching their look", async () => {
        expect((await patch({ voice: 'bf_emma' })).statusCode).toBe(204);
        expect(log.state.agents.ceo?.voice).toBe('bf_emma');
        expect((await patch({ voice: 'emma; rm -rf' })).statusCode).toBe(400);
        expect((await patch({ voice: '' })).statusCode).toBe(204);
        expect(log.state.agents.ceo?.voice).toBe('');
      });

      it('runs on codex exec with its model, sandbox and persona, and resumes the thread', async () => {
        await patch({ provider: 'codex' });
        await patch({ model: 'gpt-6-sol', effort: 'ultra', toolTier: 'workspace' });
        await say('ceo', 'hi');
        expect(await agentReply()).toBe(
          'You said: hi [model=gpt-6-sol effort=ultra sandbox=workspace-write approval=never own-config-ignored persona locked]',
        );
        await say('ceo', 'two');
        expect(await agentReply(2)).toContain('You said: two (resumed)');
        expect(log.since(0).some((e) => e.kind === 'usage' && e.source === 'codex')).toBe(true);
      });

      it("uses the owner's own Codex model and effort for Default, read-only for Talk", async () => {
        mkdirSync(join(dir, 'codex-home'), { recursive: true });
        writeFileSync(
          join(dir, 'codex-home', 'config.toml'),
          'model = "gpt-x"\nmodel_reasoning_effort = "low"\n[profiles.a]\nmodel = "other"\n',
        );
        await patch({ provider: 'codex' });
        await say('ceo', 'hi');
        expect(await agentReply()).toContain('[model=gpt-x effort=low sandbox=read-only');
      });

      it('shows web searches and commands in the world', async () => {
        await patch({ provider: 'codex' });
        await say('ceo', 'research this');
        await agentReply();
        const kinds = log
          .since(0)
          .filter((e) => e.agentId === 'ceo' && e.source === 'codex')
          .map((e) => `${e.kind}:${e.activity ?? ''}:${e.tool?.summary ?? ''}`);
        expect(kinds).toContain('tool.finished:web:market size');
        expect(kinds).toContain('tool.started:shell:ls');
      });

      it('shows attached images to Codex', async () => {
        await patch({ provider: 'codex' });
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
        await app.inject({
          method: 'POST',
          url: '/v1/agents/ceo/chat',
          headers: admin,
          payload: { content: 'look', attachments: [{ name: 'a.png', mime: 'image/png', data: png }] },
        });
        const reply = await agentReply();
        expect(reply).toContain('images=1');
        expect(reply).toContain('attached an image');
      });

      it('tells the owner why a turn failed', async () => {
        await patch({ provider: 'codex' });
        await say('ceo', 'please fail');
        expect(await agentReply()).toContain('usage limit');
        expect(log.state.agents.ceo?.status).toBe('idle');
      });

      it('starts a fresh thread when Codex no longer has the old one', async () => {
        await patch({ provider: 'codex' });
        mkdirSync(join(dir, 'runtime'), { recursive: true });
        writeFileSync(join(dir, 'runtime', 'sessions.json'), JSON.stringify({ 'codex:ceo': 'gone' }));
        const fresh = new AgentRunner(
          log,
          hub,
          [],
          [process.execPath, FAKE_CLAUDE],
          [process.execPath, FAKE_CODEX],
        );
        fresh.send('ceo', 'hello');
        const reply = await agentReply();
        expect(reply).toMatch(/^You said: hello \[/);
      });

      it('refuses to run when Codex is signed in with an API key', async () => {
        await patch({ provider: 'codex' });
        const keyed = new AgentRunner(
          log,
          hub,
          [],
          [process.execPath, FAKE_CLAUDE],
          [process.execPath, FAKE_CODEX, '--auth=apikey'],
        );
        keyed.send('ceo', 'hello');
        expect(await agentReply()).toContain('API key');
        expect(lastFix()).toBe('codex-login');
      });
    });

    describe('Claude sign-in (checked before every run)', () => {
      const agentReply = async (n = 1) => {
        await until(() => log.chat('ceo').filter((m) => m.from === 'agent').length >= n);
        return log.chat('ceo').at(-1)?.content ?? '';
      };
      const lastFix = () => log.chat('ceo').at(-1)?.fix;
      const runnerWith = (auth: string) =>
        new AgentRunner(log, hub, [], [process.execPath, FAKE_CLAUDE, auth], [process.execPath, FAKE_CODEX]);

      it('asks the owner to sign in instead of running signed out', async () => {
        runnerWith('--auth=none').send('ceo', 'hello');
        const reply = await agentReply();
        expect(reply).toContain('not signed in');
        expect(reply).not.toMatch(/Terminal|run `/);
        expect(lastFix()).toBe('claude-login');
        expect(log.state.agents.ceo?.stats.costUsd ?? 0).toBe(0);
      });

      it('refuses an Anthropic Console (API billing) sign-in', async () => {
        runnerWith('--auth=console').send('ceo', 'hello');
        expect(await agentReply()).toContain('Console');
        expect(lastFix()).toBe('claude-login');
      });

      it('offers to install Claude Code when it is missing', async () => {
        new AgentRunner(log, hub, [], [join(dir, 'no-such-claude')], [process.execPath, FAKE_CODEX]).send(
          'ceo',
          'hello',
        );
        expect(await agentReply()).toContain('not installed');
        expect(lastFix()).toBe('claude-install');
      });
    });

    it('refuses outside sessions and unknown agents', async () => {
      log.append({
        source: 'daemon',
        kind: 'agent.registered',
        agentId: 'builder',
        data: { name: 'Builder', kind: 'external', provider: 'claude' },
      });
      expect((await say('builder', 'hi')).statusCode).toBe(400);
      expect((await say('nobody', 'hi')).statusCode).toBe(404);
      expect((await say('ceo', '')).statusCode).toBe(400);
    });
  });

  describe('delegation (company tools over MCP)', () => {
    const hire = async (name: string, departmentId: string, positionId: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/v1/agents',
          headers: admin,
          payload: { name, departmentId, positionId },
        })
      ).json() as { id: string };
    const rpc = async (token: string, method: string, params: object = {}) =>
      app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      });
    const call = async (token: string, name: string, args: object = {}) => {
      const res = await rpc(token, 'tools/call', { name, arguments: args });
      const body = res.json() as { result: { content: Array<{ text: string }>; isError?: boolean } };
      return { text: body.result.content[0]?.text ?? '', isError: !!body.result.isError };
    };
    const tokenFor = (agentId: string, taskId?: string) =>
      runner.tokens.issue({ agentId, runId: 'test-run', ...(taskId ? { taskId } : {}) });

    it('speaks MCP to runs with a valid token only', async () => {
      const token = tokenFor('ceo');
      const init = await rpc(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} });
      expect(init.json()).toMatchObject({
        result: { protocolVersion: '2025-06-18', serverInfo: { name: 'offivelle' } },
      });
      const note = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}` },
        payload: { jsonrpc: '2.0', method: 'notifications/initialized' },
      });
      expect(note.statusCode).toBe(202);
      expect((await rpc('nope', 'tools/list')).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/mcp', headers: host })).statusCode).toBe(405);
      runner.tokens.revoke(token);
      expect((await rpc(token, 'tools/list')).statusCode).toBe(401);
    });

    it('gives managers delegation tools and everyone the basics', async () => {
      const kali = await hire('Kali', 'engineering', 'code-reviewer');
      const names = async (id: string) =>
        (
          (await rpc(tokenFor(id), 'tools/list')).json() as { result: { tools: Array<{ name: string }> } }
        ).result.tools.map((t) => t.name);
      expect(await names('ceo')).toEqual(
        expect.arrayContaining(['team', 'assign_task', 'hire', 'complete_task']),
      );
      const worker = await names(kali.id);
      expect(worker).toEqual(expect.arrayContaining(['team', 'my_tasks', 'complete_task', 'ask_owner']));
      expect(worker).not.toContain('assign_task');
      expect(worker).not.toContain('hire');
      const denied = await call(tokenFor(kali.id), 'assign_task', {
        assignee_id: 'ceo',
        title: 'x',
        details: 'y',
      });
      expect(denied).toMatchObject({ isError: true });
      expect((await call(tokenFor('ceo'), 'team')).text).toContain('Kali (id: kali)');
      expect((await call(tokenFor('ceo'), 'positions', { department_id: 'hr' })).text).toContain(
        'hr-manager',
      );
    });

    it('runs an assigned task and reports back to the CEO, who answers the update', async () => {
      const mia = await hire('Mia', 'research', 'market-researcher');
      const res = await call(tokenFor('ceo'), 'assign_task', {
        assignee_id: mia.id,
        title: 'Size the market',
        details: 'Find three numbers.',
      });
      expect(res.text).toMatch(/^Assigned task-/);
      const task = Object.values(log.state.tasks)[0];
      expect(task).toMatchObject({ assigneeId: 'mia', createdBy: 'ceo', title: 'Size the market' });
      await until(() => log.state.tasks[task?.id ?? '']?.status === 'done');
      // The worker saw the task in its chat, the CEO got the report and took a turn on it.
      expect(log.chat('mia')[0]).toMatchObject({ from: 'colleague', name: 'CEO' });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const ceo = log.chat('ceo');
      expect(ceo[0]).toMatchObject({ from: 'colleague', name: 'Mia' });
      expect(ceo.at(-1)?.content).toContain('Updates since your last turn');
      expect(ceo.at(-1)?.content).toContain('Size the market');
    });

    it('lets the assignee complete its task with a summary and files', async () => {
      const mia = await hire('Mia', 'research', 'market-researcher');
      const task = (
        await app.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: mia.id, title: 'slow research', detail: 'go' },
        })
      ).json() as { id: string };
      const done = await call(tokenFor(mia.id, task.id), 'complete_task', {
        task_id: task.id,
        summary: 'Market is big.',
        files: ['deliverables/market.md'],
      });
      expect(done.text).toContain('Marked');
      expect(log.state.tasks[task.id]).toMatchObject({
        status: 'done',
        result: 'Market is big.',
        files: ['deliverables/market.md'],
      });
      expect((await call(tokenFor('ceo'), 'complete_task', { task_id: task.id, summary: 'x' })).isError).toBe(
        true,
      );
    });

    it('asks the owner before hiring; approval creates the agent and tells the CEO', async () => {
      const asked = await call(tokenFor('ceo'), 'hire', {
        name: 'Hana',
        department_id: 'hr',
        position_id: 'hr-manager',
        brain: 'codex',
        abilities: 'workspace',
        instructions: 'Run hiring like a pro.',
        reason: 'We need HR first.',
      });
      expect(asked.text).toContain('Asked the owner');
      const bad = await call(tokenFor('ceo'), 'hire', {
        name: 'X',
        department_id: 'hr',
        position_id: 'ceo',
        reason: 'r',
      });
      expect(bad.isError).toBe(true);
      const pending = Object.values(log.state.approvals);
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        status: 'pending',
        title: 'Hire Hana as HR Manager (HR & People)',
        reason: 'We need HR first.',
      });
      expect(log.state.agents.hana).toBeUndefined();

      const decided = await app.inject({
        method: 'POST',
        url: `/v1/approvals/${pending[0]?.id}`,
        headers: admin,
        payload: { decision: 'approve' },
      });
      expect(decided.json()).toMatchObject({ status: 'approved', outcome: 'hana' });
      expect(log.state.agents.hana).toMatchObject({
        provider: 'codex',
        toolTier: 'workspace',
        instructions: 'Run hiring like a pro.',
        departmentId: 'hr',
      });
      expect(log.chat('ceo')[0]?.content).toContain('approved');
    });

    it('keeps a task open while its agent waits for the owner’s answer, and closes it after', async () => {
      // The CEO asks to hire (as it would in the first turn of a job that needs one)…
      await call(tokenFor('ceo'), 'hire', {
        name: 'Wren',
        department_id: 'marketing',
        position_id: 'content-writer',
        reason: 'For the welcome note.',
      });
      // …and its turn on the owner's task ends with "I asked you to approve a hire".
      const task = (
        await app.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: 'ceo', title: 'A welcome note', detail: 'Hire a writer for it.' },
        })
      ).json() as { id: string };
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      await until(() => !runner.isBusy('ceo'));
      // Not done: the request is still waiting, and the task says what it waits for.
      expect(log.state.tasks[task.id]).toMatchObject({ status: 'running' });
      expect(log.state.tasks[task.id]?.progress).toBeTruthy();

      // The owner answers; the CEO takes the next step and the job ends with that turn's result.
      const pending = Object.values(log.state.approvals).find((a) => a.status === 'pending');
      await app.inject({
        method: 'POST',
        url: `/v1/approvals/${pending?.id}`,
        headers: admin,
        payload: { decision: 'approve' },
      });
      await until(() => log.state.tasks[task.id]?.status === 'done');
      expect(log.state.tasks[task.id]?.result).toContain('Updates since your last turn');
    });

    it('hands a manager the text of what a colleague delivered', async () => {
      const mia = await hire('Mia', 'research', 'market-researcher');
      await call(tokenFor('ceo'), 'assign_task', {
        assignee_id: mia.id,
        title: 'Three numbers',
        details: 'slow',
      });
      const task = Object.values(log.state.tasks).find((t) => t.assigneeId === 'mia');
      mkdirSync(join(dir, 'workspaces', 'mia'), { recursive: true });
      writeFileSync(join(dir, 'workspaces', 'mia', 'numbers.md'), '# Numbers\n\n1. 12 million\n');
      writeFileSync(join(dir, 'workspaces', 'mia', 'chart.png'), 'not text');
      await call(tokenFor('mia', task?.id), 'complete_task', {
        summary: 'Found them.',
        files: ['numbers.md', 'chart.png', '../ceo/secret.md'],
      });
      await until(() =>
        log.chat('ceo').some((m) => m.from === 'colleague' && m.content.includes('Found them.')),
      );
      const told =
        log.chat('ceo').find((m) => m.from === 'colleague' && m.content.includes('Found them.'))?.content ??
        '';
      expect(told).toContain("Files (in Mia's folder): numbers.md, chart.png");
      expect(told).toContain('--- numbers.md ---');
      expect(told).toContain('12 million');
      // Only text is quoted, and never anything outside the colleague's own folder.
      expect(told).not.toContain('not text');
      expect(told).not.toContain('--- ../ceo/secret.md ---');
    });

    it('tells an agent’s story and shows its own files to the owner’s window, and nothing else', async () => {
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'research the market' },
      });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const story = (
        await app.inject({ method: 'GET', url: '/v1/agents/ceo/story', headers: admin })
      ).json() as {
        events: Array<{ kind: string; agentId: string; seq: number }>;
      };
      expect(story.events.every((e) => e.agentId === 'ceo')).toBe(true);
      expect(story.events.map((e) => e.kind)).toEqual(
        expect.arrayContaining(['turn.started', 'tool.started', 'message']),
      );
      expect(story.events.map((e) => e.seq)).toEqual(
        [...story.events.map((e) => e.seq)].sort((a, b) => a - b),
      );
      expect(
        (await app.inject({ method: 'GET', url: '/v1/agents/ceo/story', headers: host })).statusCode,
      ).toBe(401);

      // The CEO has made a page; the owner's window asks where to look at it.
      mkdirSync(join(dir, 'workspaces', 'ceo', 'site'), { recursive: true });
      writeFileSync(
        join(dir, 'workspaces', 'ceo', 'site', 'index.html'),
        '<h1>Hello</h1><script src="app.js"></script>',
      );
      writeFileSync(join(dir, 'workspaces', 'ceo', 'site', 'app.js'), 'document.title = "ok"');
      writeFileSync(join(dir, 'runtime', 'secret.json'), '{"admin":"SECRET"}');
      expect(
        (await app.inject({ method: 'GET', url: '/v1/agents/ceo/preview', headers: host })).statusCode,
      ).toBe(401);
      const { base } = (
        await app.inject({ method: 'GET', url: '/v1/agents/ceo/preview', headers: admin })
      ).json() as {
        base: string;
      };
      expect(base).toMatch(/^\/v1\/preview\/[\w-]{30,}\/$/);

      // The frame has no sign-in and no origin; the pass in the address is enough for the CEO's files.
      const frame = { ...host, origin: 'null' };
      const page = await app.inject({ method: 'GET', url: `${base}site/index.html`, headers: host });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('<h1>Hello</h1>');
      expect(page.headers['content-security-policy']).toContain('sandbox');
      const script = await app.inject({ method: 'GET', url: `${base}site/app.js`, headers: frame });
      expect(script.statusCode).toBe(200);
      expect(script.headers['content-type']).toContain('javascript');

      // Nothing else: not the daemon's files, not with a guessed pass, and the pass opens no other route.
      for (const url of [
        `${base}../../runtime/secret.json`,
        `${base}%2e%2e/%2e%2e/runtime/secret.json`,
        '/v1/preview/guess/site/index.html',
      ]) {
        expect((await app.inject({ method: 'GET', url, headers: host })).statusCode, url).toBe(404);
      }
      expect((await app.inject({ method: 'GET', url: '/v1/state', headers: frame })).statusCode).toBe(403);
      expect(
        (await app.inject({ method: 'POST', url: `${base}site/index.html`, headers: frame })).statusCode,
      ).not.toBe(200);
    });

    it('keeps the agent’s plan as it ticks, and what each step was given and what came back', async () => {
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'make-page for the shop' },
      });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const { events } = (
        await app.inject({ method: 'GET', url: '/v1/agents/ceo/story', headers: admin })
      ).json() as {
        events: Array<{ kind: string; tool?: { name: string; useId?: string }; data?: { plan?: unknown } }>;
      };
      // The plan is its own kind of event, whole each time, and never shows up as a tool call.
      const plans = events.filter((e) => e.kind === 'plan').map((e) => e.data?.plan);
      expect(plans).toHaveLength(3);
      expect(plans[0]).toEqual([
        { text: 'Write the page', state: 'doing' },
        { text: 'Make it look warm', state: 'todo' },
        { text: 'Check that it opens', state: 'todo' },
      ]);
      expect(plans[2]).toEqual([
        { text: 'Write the page', state: 'done' },
        { text: 'Make it look warm', state: 'done' },
        { text: 'Check that it opens', state: 'doing' },
      ]);
      expect(events.some((e) => e.tool?.name === 'TodoWrite' || e.tool?.name === 'tool')).toBe(false);

      const step = async (useId: string, headers: Record<string, string> = admin) =>
        app.inject({ method: 'GET', url: `/v1/agents/ceo/steps/${useId}`, headers });
      // A file it wrote: its name inside the agent's folder and what was written.
      expect((await step('w2')).json()).toMatchObject({
        tool: 'Write',
        input: { file: 'site/style.css', content: 'h1 { color: rgb(120, 60, 20); }' },
      });
      // A command: what was run and what the computer answered.
      expect((await step('c1')).json()).toMatchObject({
        tool: 'Bash',
        input: { command: 'ls site' },
        result: { text: 'app.js\nindex.html\nstyle.css' },
      });
      // A failed one says why, and a secret on the command line is not kept.
      const failed = (await step('c2')).json() as { input: { command: string }; result: unknown };
      expect(failed.result).toEqual({ text: 'open-browser: command not found', failed: true });
      expect(failed.input.command).toContain('[redacted]');
      expect(JSON.stringify(failed)).not.toContain('abcdefgh12345678');
      // Only for the owner, only for steps that exist, only for the agent that took them.
      expect((await step('c1', host)).statusCode).toBe(401);
      expect((await step('nope')).statusCode).toBe(404);
      expect(
        (await app.inject({ method: 'GET', url: '/v1/agents/nobody/steps/c1', headers: admin })).statusCode,
      ).toBe(404);
    });

    it('has the agent explain its last job in plain words, as a question about the job', async () => {
      const explain = (headers: Record<string, string> = admin) =>
        app.inject({ method: 'POST', url: '/v1/agents/ceo/explain', headers });
      expect((await explain(host)).statusCode).toBe(401);
      expect(
        (await app.inject({ method: 'POST', url: '/v1/agents/nobody/explain', headers: admin })).statusCode,
      ).toBe(404);
      expect((await explain()).statusCode).toBe(202);
      await until(() => log.chat('ceo').some((m) => m.from === 'agent') && !runner.isBusy('ceo'));
      const chat = log.chat('ceo');
      // The chat shows a short request, not the instructions the agent got…
      expect(chat[0]).toMatchObject({ from: 'owner', content: 'Explain that simply, please.' });
      expect(chat[1]).toMatchObject({
        from: 'agent',
        content: 'I made a small page for the shop with a headline. It is ready to look at.',
      });
      // …and the request is marked, so the Screen keeps showing the job it is about.
      const asked = log.forAgent('ceo').find((e) => e.kind === 'message' && e.data?.explain === true);
      expect(asked?.data).toMatchObject({ explain: true, chat: { from: 'owner' } });
      // Not while everything is stopped.
      await app.inject({ method: 'POST', url: '/v1/killswitch', headers: admin, payload: { engaged: true } });
      expect((await explain()).statusCode).toBe(423);
    });

    it('keeps a Map of the company that agents ask instead of opening files, and the owner can look at', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { toolTier: 'workspace' },
      });
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'make-page for the shop' },
      });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent') && !runner.isBusy('ceo'));

      // The owner's picture: only for the owner.
      expect((await app.inject({ method: 'GET', url: '/v1/map', headers: host })).statusCode).toBe(401);
      const map = (await app.inject({ method: 'GET', url: '/v1/map', headers: admin })).json() as {
        nodes: Array<{ id: string; kind: string; label: string }>;
        links: Array<{ from: string; to: string; kind: string; sure: boolean }>;
      };
      const ids = map.nodes.map((n) => n.id);
      expect(ids).toEqual(
        expect.arrayContaining([
          'agent:ceo',
          'file:ceo/site/index.html',
          'file:ceo/site/style.css',
          'piece:ceo/site/index.html#Fresh coffee',
        ]),
      );
      // The page uses its style sheet (read from the page), and the CEO made both (from the record).
      expect(map.links).toContainEqual({
        from: 'file:ceo/site/index.html',
        to: 'file:ceo/site/style.css',
        kind: 'uses',
        sure: true,
      });
      expect(map.links).toContainEqual({
        from: 'agent:ceo',
        to: 'file:ceo/site/style.css',
        kind: 'made',
        sure: true,
      });
      // The daemon's own files are not on it.
      expect(ids.some((id) => /tokens|world\.db|runtime/.test(id))).toBe(false);

      // An agent asks the Map through its company tools.
      const token = tokenFor('ceo');
      const names = (
        (await rpc(token, 'tools/list', {})).json() as { result: { tools: Array<{ name: string }> } }
      ).result.tools.map((t) => t.name);
      expect(names).toEqual(expect.arrayContaining(['map_find', 'map_explain', 'map_path', 'map_overview']));
      expect((await call(token, 'map_find', { query: 'style' })).text).toContain('[file:ceo/site/style.css]');
      const explained = (await call(token, 'map_explain', { what: 'file:ceo/site/index.html' })).text;
      expect(explained).toContain('It uses:');
      expect(explained).toContain('style.css');
      expect(explained).toContain('It was made or changed by:');
      expect((await call(token, 'map_path', { from: 'app.js', to: 'style.css' })).text).toContain(
        'index.html uses style.css',
      );
      expect((await call(token, 'map_overview')).text).toMatch(/The map has .* files/);
    });

    it('keeps a crash for the owner’s answer and lets only the owner give it', async () => {
      const post = (url: string, payload: unknown, headers: Record<string, string> = admin) =>
        app.inject({ method: 'POST', url, headers, payload: payload as object });
      expect((await app.inject({ method: 'GET', url: '/v1/crashes', headers: host })).statusCode).toBe(401);
      expect((await post('/v1/crashes', { where: 'panel', what: 'x' }, host)).statusCode).toBe(401);
      expect((await post('/v1/crashes/choice', { choice: 'on' }, host)).statusCode).toBe(401);
      expect((await post('/v1/crashes', { where: 'panel' })).statusCode).toBe(400);
      expect((await post('/v1/crashes/choice', { choice: 'maybe' })).statusCode).toBe(400);

      expect(
        (await post('/v1/crashes', { where: 'panel', what: 'TypeError: x is undefined\n at Panel' })).json(),
      ).toEqual({
        done: 'kept',
      });
      const status = (await app.inject({ method: 'GET', url: '/v1/crashes', headers: admin })).json() as {
        choice: string;
        waiting: Array<{ where: string; what: string }>;
      };
      expect(status.choice).toBe('ask');
      expect(status.waiting).toMatchObject([
        { where: 'screen:panel', what: 'TypeError: x is undefined\n at Panel' },
      ]);
      // "No": what was waiting is thrown away, and nothing is kept from now on.
      expect((await post('/v1/crashes/choice', { choice: 'off' })).json()).toEqual({
        choice: 'off',
        sent: 0,
      });
      expect((await post('/v1/crashes', { where: 'panel', what: 'again' })).json()).toEqual({
        done: 'dropped',
      });
    });

    it('keeps a record of what people changed, for the owner to read', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { toolTier: 'workspace' },
      });
      await app.inject({ method: 'GET', url: '/v1/state', headers: admin });
      expect((await app.inject({ method: 'GET', url: '/v1/audit', headers: host })).statusCode).toBe(401);
      const { events } = (await app.inject({ method: 'GET', url: '/v1/audit', headers: admin })).json() as {
        events: Array<{
          kind: string;
          data: { method: string; route: string; status: number; actor: { role: string } };
        }>;
      };
      // Changes are recorded (who, which action, how it went); looking at things is not.
      expect(events.every((e) => e.kind === 'audit')).toBe(true);
      const last = events.at(-1)?.data;
      expect(last).toMatchObject({ method: 'PATCH', route: '/v1/agents/:id', actor: { role: 'owner' } });
      expect(last?.status).toBeLessThan(300);
      expect(events.some((e) => e.data.method === 'GET')).toBe(false);
      // What was sent is never in the record: no bodies, so no keys or messages.
      expect(JSON.stringify(events)).not.toContain('workspace');
    });

    it('lets only the owner ask to go back to a backup, and only to one that exists', async () => {
      const restore = (name: unknown, headers: Record<string, string> = admin) =>
        app.inject({ method: 'POST', url: '/v1/backups/restore', headers, payload: { name } });
      const made = (await app.inject({ method: 'POST', url: '/v1/backup', headers: admin })).json() as {
        path: string;
      };
      const name = basename(made.path);
      expect((await restore(name, host)).statusCode).toBe(401);
      expect((await restore(undefined)).statusCode).toBe(400);
      expect((await restore('world-nope.db')).statusCode).toBe(404);
      expect((await restore('../world.db')).statusCode).toBe(404);
      expect(existsSync(join(dir, 'runtime', 'restore.json'))).toBe(false);
      // Asked for: written down for the next start (this daemon has nobody to start it again).
      expect((await restore(name)).json()).toEqual({ restarts: false });
      expect(JSON.parse(readFileSync(join(dir, 'runtime', 'restore.json'), 'utf8'))).toEqual({ name });
    });

    it('gives a receipt of the files a job changed, and undoes them (and the undo) on request', async () => {
      const site = join(dir, 'workspaces', 'ceo', 'site');
      const receipts = () =>
        log
          .forAgent('ceo')
          .filter((e) => e.kind === 'receipt')
          .map(
            (e) => e.data?.receipt as { runId: string; created: string[]; removed: string[]; undid?: string },
          );
      const chat = async (content: string) => {
        const before = log.chat('ceo').filter((m) => m.from === 'agent').length;
        await app.inject({
          method: 'POST',
          url: '/v1/agents/ceo/chat',
          headers: admin,
          payload: { content },
        });
        await until(
          () => log.chat('ceo').filter((m) => m.from === 'agent').length > before && !runner.isBusy('ceo'),
        );
      };
      const undo = (runId: unknown, headers: Record<string, string> = admin) =>
        app.inject({ method: 'POST', url: '/v1/agents/ceo/undo', headers, payload: { runId } });

      // An agent that can't write files changes nothing, so there is nothing to remember.
      await chat('hello');
      expect(receipts()).toEqual([]);

      await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { toolTier: 'workspace' },
      });
      await chat('make-page for the shop');
      const [made] = receipts();
      expect(made).toMatchObject({
        created: ['site/app.js', 'site/index.html', 'site/style.css'],
        changed: [],
        removed: [],
        total: 3,
      });
      // Its own papers (the company brief, its instructions) are not "changes".
      expect(existsSync(join(site, 'index.html'))).toBe(true);

      // Only the owner, only a job that is known.
      expect((await undo(made?.runId, host)).statusCode).toBe(401);
      expect((await undo('no-such-job')).statusCode).toBe(404);
      expect((await undo('../../runtime/tokens')).statusCode).toBe(404);
      expect((await undo(undefined)).statusCode).toBe(404);

      const undone = (await undo(made?.runId)).json() as {
        receipt: { runId: string; undid: string; removed: string[] };
      };
      expect(undone.receipt.undid).toBe(made?.runId);
      expect(undone.receipt.removed).toEqual(['site/app.js', 'site/index.html', 'site/style.css']);
      expect(existsSync(site)).toBe(false);
      // The undo is in the story, and can be undone itself: the page is back.
      expect(receipts()[1]).toMatchObject({ undid: made?.runId, runId: undone.receipt.runId });
      expect((await undo(undone.receipt.runId)).statusCode).toBe(200);
      expect(readFileSync(join(site, 'style.css'), 'utf8')).toBe('h1 { color: rgb(120, 60, 20); }');
      // Undoing what is already as it was changes nothing and says so.
      await undo(receipts()[2]?.runId);
      expect(existsSync(site)).toBe(false);
      expect(((await undo(made?.runId)).json() as { receipt: unknown }).receipt).toBeNull();
    });

    it('approves or declines everything at once', async () => {
      for (const name of ['Ana', 'Ben']) {
        await call(tokenFor('ceo'), 'hire', {
          name,
          department_id: 'sales',
          position_id: 'sdr',
          reason: 'growth',
        });
      }
      const res = await app.inject({
        method: 'POST',
        url: '/v1/approvals',
        headers: admin,
        payload: { decision: 'deny', note: 'not yet' },
      });
      expect((res.json() as Array<{ status: string }>).map((a) => a.status)).toEqual(['denied', 'denied']);
      expect(log.state.agents.ana).toBeUndefined();
    });

    it('cancels queued tasks and limits background work to three at a time', async () => {
      const ids: string[] = [];
      for (const [i, name] of ['Ava', 'Bo', 'Cy', 'Di'].entries()) {
        ids.push((await hire(name, 'research', i % 2 ? 'research-analyst' : 'market-researcher')).id);
      }
      let most = 0;
      const watch = setInterval(() => {
        most = Math.max(most, ids.filter((id) => runner.isBusy(id)).length);
      }, 5);
      const tasks: string[] = [];
      for (const id of ids) {
        const t = await app.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: id, title: `slow job for ${id}` },
        });
        tasks.push((t.json() as { id: string }).id);
      }
      const cancel = await app.inject({
        method: 'POST',
        url: `/v1/tasks/${tasks[3]}/cancel`,
        headers: admin,
      });
      expect(cancel.json()).toMatchObject({ status: 'cancelled' });
      await until(() => tasks.slice(0, 3).every((t) => log.state.tasks[t]?.status === 'done'));
      clearInterval(watch);
      expect(most).toBe(3);
      expect(log.state.tasks[tasks[3] ?? '']?.status).toBe('cancelled');
      expect(runner.isBusy(ids[3] ?? '')).toBe(false);
    });
  });

  describe('safety: Front Desk approvals, kill switch, pause, stop', () => {
    const hook = (token: string, tool_name: string, tool_input: object) =>
      app.inject({
        method: 'POST',
        url: '/v1/runs/hook',
        headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: { hook_event_name: 'PreToolUse', tool_name, tool_input },
      });
    const verdict = (res: { json: () => unknown }) =>
      (
        res.json() as {
          hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string };
        }
      ).hookSpecificOutput;
    const tokenFor = (agentId: string) =>
      runner.tokens.issue({ agentId, runId: 'run-x', cwd: join(dir, 'workspaces', agentId) });
    const pendingTool = () =>
      Object.values(log.state.approvals).find((a) => a.kind === 'tool' && a.status === 'pending');

    it('runs everyday commands, blocks forbidden ones, and leaves other tools to normal permissions', async () => {
      const token = tokenFor('ceo');
      expect(verdict(await hook(token, 'Bash', { command: 'ls && pnpm test' }))?.permissionDecision).toBe(
        'allow',
      );
      expect((await hook(token, 'Read', { file_path: 'notes.md' })).json()).toEqual({});
      const blocked = verdict(await hook(token, 'Bash', { command: 'cat ~/.ssh/id_rsa' }));
      expect(blocked?.permissionDecision).toBe('deny');
      expect(log.since(0).some((e) => e.kind === 'alert' && e.text?.startsWith('Blocked CEO'))).toBe(true);
      expect((await hook('bad', 'Bash', { command: 'ls' })).statusCode).toBe(401);
    });

    it('holds a risky command until the owner approves; "always" remembers it', async () => {
      const token = tokenFor('ceo');
      const waiting = hook(token, 'Bash', { command: 'git push origin main' });
      await until(() => !!pendingTool());
      const ask = pendingTool();
      expect(ask?.tool).toMatchObject({ summary: 'git push origin main', signature: 'git push' });
      expect(log.state.agents.ceo?.status).toBe('waiting');
      await app.inject({
        method: 'POST',
        url: `/v1/approvals/${ask?.id}`,
        headers: admin,
        payload: { decision: 'always' },
      });
      expect(verdict(await waiting)?.permissionDecision).toBe('allow');
      expect(log.state.agents.ceo?.allow).toEqual(['git push']);
      // Remembered: no new request…
      expect(
        verdict(await hook(token, 'Bash', { command: 'git push -u origin x' }))?.permissionDecision,
      ).toBe('allow');
      // …unless the run has read the web since.
      await hook(token, 'WebFetch', { url: 'https://example.com' });
      const again = hook(token, 'Bash', { command: 'git push origin main' });
      await until(() => !!pendingTool());
      expect(pendingTool()?.tool?.why).toContain('after reading the web');
      await app.inject({
        method: 'POST',
        url: `/v1/approvals/${pendingTool()?.id}`,
        headers: admin,
        payload: { decision: 'deny', note: 'not today' },
      });
      const denied = verdict(await again);
      expect(denied?.permissionDecision).toBe('deny');
      expect(denied?.permissionDecisionReason).toContain('not today');
    });

    it('kill switch stops runs, declines waiting requests and blocks new messages until released', async () => {
      const waiting = hook(tokenFor('ceo'), 'Bash', { command: 'curl https://x.dev' });
      await until(() => !!pendingTool());
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'slow please' },
      });
      await until(() => runner.isBusy('ceo'));
      const kill = await app.inject({
        method: 'POST',
        url: '/v1/killswitch',
        headers: admin,
        payload: { engaged: true },
      });
      expect(kill.json()).toMatchObject({ engaged: true, stopped: 1 });
      expect(verdict(await waiting)?.permissionDecision).toBe('deny');
      expect(log.state.killswitch).toBe(true);
      await until(() => !runner.isBusy('ceo'));
      expect(log.chat('ceo').at(-1)?.content).toContain('kill switch');
      const refused = await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'hi' },
      });
      expect(refused.statusCode).toBe(423);
      await app.inject({
        method: 'POST',
        url: '/v1/killswitch',
        headers: admin,
        payload: { engaged: false },
      });
      expect(log.state.killswitch).toBe(false);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/agents/ceo/chat',
            headers: admin,
            payload: { content: 'hi' },
          })
        ).statusCode,
      ).toBe(202);
    });

    it('pause holds tasks until resumed; Stop ends one agent’s run', async () => {
      const mia = (
        await app.inject({
          method: 'POST',
          url: '/v1/agents',
          headers: admin,
          payload: { name: 'Mia', departmentId: 'research', positionId: 'market-researcher' },
        })
      ).json() as { id: string };
      await app.inject({ method: 'POST', url: '/v1/pause', headers: admin, payload: { paused: true } });
      const task = (
        await app.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: mia.id, title: 'slow work' },
        })
      ).json() as { id: string };
      await new Promise((r) => setTimeout(r, 150));
      expect(log.state.tasks[task.id]?.status).toBe('queued');
      await app.inject({ method: 'POST', url: '/v1/pause', headers: admin, payload: { paused: false } });
      await until(() => runner.isBusy(mia.id));
      const stop = await app.inject({ method: 'POST', url: `/v1/agents/${mia.id}/stop`, headers: admin });
      expect(stop.json()).toEqual({ stopped: true });
      await until(() => log.state.tasks[task.id]?.status === 'failed');
      expect(log.chat(mia.id).at(-1)?.content).toBe('⏹ Stopped by the owner.');
    });

    it('holds background work when the daily budget is spent, until it is raised', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/company',
        headers: admin,
        payload: { dailyBudgetUsd: 0.001 },
      });
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'hi' },
      });
      await until(() => log.state.today.costUsd >= 0.001 && !runner.isBusy('ceo'));
      const mia = (
        await app.inject({
          method: 'POST',
          url: '/v1/agents',
          headers: admin,
          payload: { name: 'Mia', departmentId: 'research', positionId: 'market-researcher' },
        })
      ).json() as { id: string };
      const task = (
        await app.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: mia.id, title: 'work' },
        })
      ).json() as { id: string };
      await new Promise((r) => setTimeout(r, 150));
      expect(log.state.tasks[task.id]?.status).toBe('queued');
      expect(log.since(0).some((e) => e.kind === 'alert' && e.text?.includes('budget'))).toBe(true);
      await app.inject({
        method: 'PATCH',
        url: '/v1/company',
        headers: admin,
        payload: { dailyBudgetUsd: 0 },
      });
      await until(() => log.state.tasks[task.id]?.status === 'done');
    });

    it('keeps the last 10% of the Claude 5-hour window for the owner', async () => {
      const soon = Math.floor(Date.now() / 1000) + 3600;
      hub.publish(
        log.append({
          source: 'claude_stream',
          kind: 'quota',
          agentId: 'ceo',
          data: { status: 'allowed', windows: { five_hour: { utilization: 0.93, resetsAt: soon } } },
        }),
      );
      expect(runner.backgroundHold()?.reason).toContain('93%');
      // Paid extra usage: background work waits too (the owner's own messages still run).
      log.append({
        source: 'daemon',
        kind: 'quota',
        agentId: 'ceo',
        data: {
          status: 'allowed',
          windows: { five_hour: { utilization: 0.5, resetsAt: Math.floor(Date.now() / 1000) + 3600 } },
          overage: { status: 'allowed', using: true },
        },
      });
      expect(runner.backgroundHold()?.reason).toContain('extra usage');
      expect(log.state.quota?.overage).toEqual({ status: 'allowed', using: true });
      const res = await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'still me' },
      });
      expect(res.json()).toEqual({ status: 'started' });
    });

    it('gives Full agents commands that only the policy check can allow', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { toolTier: 'full' },
      });
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'hi' },
      });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      const reply = log.chat('ceo').at(-1)?.content ?? '';
      expect(reply).toContain(
        'tools=Read,Grep,Glob,WebSearch,WebFetch,TodoWrite,TaskCreate,TaskUpdate,TaskList,TaskGet,Write,Edit,Bash',
      );
      expect(reply).toContain(
        'allowed=Read,Grep,Glob,WebSearch,WebFetch,TodoWrite,TaskCreate,TaskUpdate,TaskList,TaskGet,Write,Edit',
      );
      expect(reply).not.toMatch(/allowed=[^\]]*Bash/);
    });

    it('works in its own git worktree of a project, on its own branch', async () => {
      const repo = mkdtempSync(join(tmpdir(), 'offivelle-project-'));
      const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' }).toString();
      git('init', '-q', '-b', 'main');
      writeFileSync(join(repo, 'README.md'), '# p\n');
      git('add', '.');
      git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
      const bad = await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { project: dir },
      });
      expect(bad.statusCode).toBe(400);
      const ok = await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { project: repo },
      });
      expect(ok.statusCode).toBe(204);
      await app.inject({
        method: 'POST',
        url: '/v1/agents/ceo/chat',
        headers: admin,
        payload: { content: 'hi' },
      });
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      expect(log.chat('ceo').at(-1)?.content).toContain('add-dir=home cwd=worktrees/ceo');
      expect(git('branch', '--list', 'offivelle/ceo')).toContain('offivelle/ceo');
      git('worktree', 'remove', '--force', join(dir, 'worktrees', 'ceo'));
      rmSync(repo, { recursive: true, force: true });
    });
  });

  describe('company memory (Offivelle Bots vault)', () => {
    let vaultApp: FastifyInstance;
    let vault: Vault;
    let vaultDir: string;
    beforeEach(async () => {
      vaultDir = mkdtempSync(join(tmpdir(), 'offivelle-vault-'));
      vault = new Vault(join(vaultDir, 'Offivelle Vault'), { git: false });
      vaultApp = await buildServer(log, hub, tokens, runner, { vault });
    });
    afterEach(async () => {
      await vaultApp.close();
      rmSync(vaultDir, { recursive: true, force: true });
    });
    const rpcCall = async (agentId: string, name: string, args: object) => {
      const token = runner.tokens.issue({ agentId, runId: 'r' });
      const res = await vaultApp.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}` },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return (res.json() as { result: { content: Array<{ text: string }> } }).result.content[0]?.text ?? '';
    };

    it('files finished work as a deliverable with its files, and keeps a journal', async () => {
      const mia = (
        await vaultApp.inject({
          method: 'POST',
          url: '/v1/agents',
          headers: admin,
          payload: { name: 'Mia', departmentId: 'research', positionId: 'market-researcher' },
        })
      ).json() as { id: string };
      mkdirSync(join(dir, 'workspaces', mia.id, 'deliverables'), { recursive: true });
      writeFileSync(join(dir, 'workspaces', mia.id, 'deliverables', 'market.md'), '# Market\nBig.\n');
      const task = (
        await vaultApp.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: mia.id, title: 'slow sizing' },
        })
      ).json() as { id: string };
      await rpcCall(mia.id, 'complete_task', {
        task_id: task.id,
        summary: 'It is big.',
        files: ['deliverables/market.md'],
      });
      await until(() => vault.notes('Deliverables').length > 0);
      await vault.flush();
      const note = vault.notes('Deliverables').find((n) => n.endsWith('slow sizing.md')) ?? '';
      expect(vault.read(note)).toContain('It is big.');
      expect(vault.read(note)).toMatch(/^---\ntype: "deliverable"\nagent: "Mia"/);
      expect(vault.notes('Deliverables').some((n) => n.endsWith('market.md'))).toBe(true);
      const journal = vault.notes('Journal')[0] ?? '';
      expect(vault.read(journal)).toContain('finished “slow sizing”');
      const listing = (await vaultApp.inject({ method: 'GET', url: '/v1/vault', headers: admin })).json() as {
        recent: string[];
      };
      expect(listing.recent).toContain(note);
    });

    it('tidies up memory on demand and files the report in the journal', async () => {
      const res = await vaultApp.inject({ method: 'POST', url: '/v1/dream', headers: admin });
      expect(res.statusCode).toBe(202);
      await until(() => vault.notes('Journal').some((n) => n.includes('memory tidy-up')));
      await vault.flush();
      const note = vault.notes('Journal').find((n) => n.includes('memory tidy-up')) ?? '';
      const text = vault.read(note) ?? '';
      expect(text).toMatch(/^---\ntype: dream/);
      expect(text).toContain('Nightly memory tidy-up'); // the fake CLI echoes the prompt back
      expect((await app.inject({ method: 'POST', url: '/v1/dream', headers: admin })).statusCode).toBe(412);
    });

    it('keeps memories the owner approves, and agents can recall them', async () => {
      expect(
        await rpcCall('ceo', 'remember', {
          title: 'Brand voice',
          note: 'Warm and short. Never use jargon.',
          why: 'consistency',
        }),
      ).toContain('Sent to the owner');
      const ask = Object.values(log.state.approvals).find((a) => a.kind === 'memory');
      expect(ask).toMatchObject({ status: 'pending', memory: { title: 'Brand voice' } });
      await vaultApp.inject({
        method: 'POST',
        url: `/v1/approvals/${ask?.id}`,
        headers: admin,
        payload: { decision: 'approve' },
      });
      await until(() => vault.read('Memory/Brand voice.md') !== null);
      expect(await rpcCall('ceo', 'recall', { query: 'brand voice jargon' })).toContain(
        'Memory/Brand voice.md',
      );
      expect(await rpcCall('ceo', 'read_note', { path: 'Memory/Brand voice.md' })).toContain(
        'Never use jargon',
      );
    });
  });

  describe('restarts and the owner terminal', () => {
    it('closes turns a restart cut off, with a "send again" offer', async () => {
      hub.publish(log.append({ source: 'daemon', kind: 'turn.started', agentId: 'ceo', activity: 'think' }));
      expect(log.state.agents.ceo?.status).toBe('thinking');
      expect(runner.recover()).toEqual(['ceo']);
      expect(log.state.agents.ceo?.status).toBe('idle');
      expect(log.chat('ceo').at(-1)).toMatchObject({ from: 'agent', retry: true });
    });

    it('shows a watched session as idle again when it went silent in the middle of a step', async () => {
      // The owner's own Claude Code session, seen through its hooks, closed mid-command.
      hub.publish(
        log.append({
          source: 'hook',
          kind: 'tool.started',
          agentId: 'watched',
          activity: 'shell',
          tool: { name: 'Bash', summary: 'pnpm build', risk: 'routine' },
        }),
      );
      expect(log.state.agents.watched).toMatchObject({ kind: 'external', status: 'working' });
      // Still within the hour: it may simply be a long command.
      expect(runner.settleWatched(Date.now() + 20 * 60_000)).toEqual([]);
      expect(log.state.agents.watched?.status).toBe('working');
      // The team's own agents are never touched by this (their runs end themselves).
      hub.publish(log.append({ source: 'daemon', kind: 'turn.started', agentId: 'ceo', activity: 'think' }));
      expect(runner.settleWatched(Date.now() + 2 * 3_600_000)).toEqual(['watched']);
      expect(log.state.agents.watched?.status).toBe('idle');
      expect(log.state.agents.ceo?.status).toBe('thinking');
      runner.recover();
    });

    it('opens terminals on this Mac only', async () => {
      const lan = await app.inject({
        method: 'GET',
        url: '/v1/terminals',
        headers: { ...admin, 'x-forwarded-for': '192.168.1.50' },
      });
      expect(lan.statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url: '/v1/terminals', headers: host })).statusCode).toBe(401);
      const opened = await app.inject({
        method: 'POST',
        url: '/v1/terminals',
        headers: admin,
        payload: { kind: 'shell', cols: 80, rows: 24 },
      });
      expect(opened.statusCode).toBe(201);
      const { id } = opened.json() as { id: string };
      const list = (await app.inject({ method: 'GET', url: '/v1/terminals', headers: admin })).json() as {
        terminals: Array<{ id: string; kind: string }>;
      };
      expect(list.terminals).toEqual([expect.objectContaining({ id, kind: 'shell' })]);
      expect(
        (await app.inject({ method: 'DELETE', url: `/v1/terminals/${id}`, headers: admin })).statusCode,
      ).toBe(204);
      expect(
        (await app.inject({ method: 'POST', url: '/v1/terminals', headers: admin, payload: { kind: 'rm' } }))
          .statusCode,
      ).toBe(400);
    });
  });

  describe('setup (getting a brain ready in the app)', () => {
    it('is for the owner on this computer only, and validates what it is asked to download', async () => {
      expect((await app.inject({ method: 'GET', url: '/v1/setup', headers: host })).statusCode).toBe(401);
      const status = await app.inject({ method: 'GET', url: '/v1/setup', headers: admin });
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({
        brains: { claude: expect.any(Object), codex: expect.any(Object), ollama: expect.any(Object) },
        machine: { ramGb: expect.any(Number) },
        jobs: [],
      });
      const bad = await app.inject({
        method: 'POST',
        url: '/v1/setup/ollama/pull',
        headers: admin,
        payload: { model: '$(rm -rf ~)' },
      });
      expect(bad.statusCode).toBe(400);
      expect(
        (await app.inject({ method: 'GET', url: '/v1/setup/jobs/nope', headers: admin })).statusCode,
      ).toBe(404);
    });

    it('Offivelle Cluster: says whether it is here, and takes only a Hugging Face model for it', async () => {
      const saved = { ...process.env };
      process.env.OFFIVELLE_CLUSTER_ANY = '1';
      process.env.OFFIVELLE_CLUSTER_URL = 'http://127.0.0.1:9';
      try {
        const status = await app.inject({ method: 'GET', url: '/v1/setup', headers: admin });
        expect(status.json().brains.cluster).toMatchObject({ supported: true, running: false, models: [] });
        const system = await app.inject({ method: 'GET', url: '/v1/system', headers: admin });
        expect(system.json().cluster).toMatchObject({ supported: true, running: false });
        for (const link of ['$(rm -rf ~)', 'qwen3', 'a/b/c', 'https://example.com/a/b', '']) {
          const bad = await app.inject({
            method: 'POST',
            url: '/v1/setup/cluster/model',
            headers: admin,
            payload: { link },
          });
          expect(bad.statusCode, link).toBe(400);
        }
        const ok = await app.inject({
          method: 'POST',
          url: '/v1/setup/cluster/model',
          headers: admin,
          payload: { link: 'https://huggingface.co/mlx-community/Qwen3-8B-4bit/tree/main' },
        });
        expect(ok.statusCode).toBe(202);
        expect(ok.json()).toMatchObject({ kind: 'cluster-model' });
        // Another Mac: only one Cluster itself lists (never an address the page made up).
        const elsewhere = await app.inject({
          method: 'POST',
          url: '/v1/setup/cluster/model',
          headers: admin,
          payload: { link: 'mlx-community/Qwen3-8B-4bit', node: 'http://evil.example:7420' },
        });
        expect(elsewhere.statusCode).toBe(400);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/setup/cluster/model',
              headers: host,
              payload: { link: 'mlx-community/Qwen3-8B-4bit' },
            })
          ).statusCode,
        ).toBe(401);
      } finally {
        process.env = saved;
      }
    });

    it('a bot can think with Offivelle Cluster instead of Ollama, and switching starts from its default model', async () => {
      const ceo = Object.values(log.state.agents).find((a) => a.positionId === 'ceo');
      if (!ceo) throw new Error('no CEO');
      const set = (payload: object) =>
        app.inject({ method: 'PATCH', url: `/v1/agents/${ceo.id}`, headers: admin, payload });
      expect((await set({ provider: 'ollama', model: 'qwen3:8b' })).statusCode).toBeLessThan(300);
      expect((await set({ engine: 'cluster' })).statusCode).toBeLessThan(300);
      expect(log.state.agents[ceo.id]).toMatchObject({
        provider: 'ollama',
        engine: 'cluster',
        model: 'default',
      });
      expect((await set({ engine: 'nope' })).statusCode).toBe(400);
    });

    it('turns "About you" into the owner\'s own company brief', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/setup/profile',
        headers: admin,
        payload: {
          ownerName: 'Ana',
          business: 'We roast specialty coffee in Lisbon and sell it to cafés.',
          customers: 'Independent cafés in Portugal',
          goal: 'Sign 10 new cafés',
          language: 'pt-BR',
        },
      });
      expect(res.statusCode).toBe(204);
      expect(log.state.company).toMatchObject({
        name: "Ana's Company",
        mission: 'We roast specialty coffee in Lisbon and sell it to cafés.',
        language: 'pt-BR',
      });
      const brief = await app.inject({ method: 'GET', url: '/v1/company/brief', headers: admin });
      expect(brief.body).toContain('Independent cafés in Portugal');
      expect(brief.body).toContain('Brazilian Portuguese');
      expect(brief.body).not.toContain('Offivelle Bots HQ');
      expect(
        (await app.inject({ method: 'POST', url: '/v1/setup/profile', headers: admin, payload: {} }))
          .statusCode,
      ).toBe(400);
    });

    it('gives the CEO a quick first job that it finishes alone, fast', async () => {
      runner.mcpUrl = 'http://127.0.0.1:9/mcp';
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/setup/starter',
          headers: admin,
          payload: { jobId: 'homepage', note: 'We sell sourdough.' },
        });
        expect(res.statusCode).toBe(201);
        const task = res.json() as { id: string };
        expect(log.state.tasks[task.id]).toMatchObject({
          assigneeId: 'ceo',
          createdBy: 'owner',
          quick: true,
        });
        await until(() => log.state.tasks[task.id]?.status === 'done');
        const result = log.state.tasks[task.id]?.result ?? '';
        expect(result).toContain('quick first job');
        expect(result).toContain('We sell sourdough.');
        expect(result).toContain('effort=low');
        expect(result).not.toContain('company-tools');
      } finally {
        runner.mcpUrl = undefined;
      }
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/setup/starter',
            headers: admin,
            payload: { jobId: 'x' },
          })
        ).statusCode,
      ).toBe(400);
    });
  });

  describe('made 3D objects', () => {
    it('needs a connected Hugging Face account and checks tokens before saving them', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/props',
        headers: admin,
        payload: { name: 'Espresso', prompt: 'an espresso machine', roomId: 'ceo' },
      });
      expect(res.statusCode).toBe(412);
      expect(res.json().error).toContain('Hugging Face');
      const bad = await app.inject({
        method: 'POST',
        url: '/v1/integrations/huggingface',
        headers: admin,
        payload: { token: 'not-a-token' },
      });
      expect(bad.statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/v1/integrations', headers: admin })).json()).toEqual({
        huggingface: { connected: false },
      });
    });

    it('moves, removes and serves only real objects', async () => {
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: '/v1/props/prop-00000000',
            headers: admin,
            payload: { rot: 45 },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (await app.inject({ method: 'DELETE', url: '/v1/props/prop-00000000', headers: admin })).statusCode,
      ).toBe(404);
      expect(
        (await app.inject({ method: 'GET', url: '/v1/props/..%2F..%2Fx/model.glb', headers: admin }))
          .statusCode,
      ).toBe(404);
      expect(
        (await app.inject({ method: 'GET', url: '/v1/props/prop-00000000/secret.txt', headers: admin }))
          .statusCode,
      ).toBe(404);
    });

    it('marks objects that were being made when Offivelle Bots stopped as failed', async () => {
      const prop = {
        id: 'prop-12345678',
        name: 'Plant',
        source: 'described',
        roomId: 'ceo',
        x: 35,
        z: 20,
        rot: 0,
        height: 1,
        status: 'making',
        createdAt: Date.now(),
      };
      log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: 'system',
        data: { change: { op: 'prop.upsert', prop } },
      });
      const again = await buildServer(log, hub, tokens, runner);
      expect(log.state.madeProps['prop-12345678']).toMatchObject({ status: 'failed' });
      await again.close();
    });
  });

  describe('local models and the fallback brain', () => {
    let ollama: import('node:http').Server;
    beforeEach(async () => {
      const { createServer } = await import('node:http');
      ollama = createServer((req, res) => {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/tags') {
          res.end(
            JSON.stringify({
              models: [{ name: 'tiny:4b', details: { parameter_size: '4B' } }, { name: 'gpt-oss:20b' }],
            }),
          );
        } else if (req.url === '/api/show') {
          res.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
        } else res.end('{}');
      });
      await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', () => r()));
      const port = (ollama.address() as import('node:net').AddressInfo).port;
      process.env.OFFIVELLE_OLLAMA_URL = `http://127.0.0.1:${port}`;
    });
    afterEach(() => {
      ollama.close();
      delete process.env.OFFIVELLE_OLLAMA_URL;
    });
    const say = (content: string) =>
      app.inject({ method: 'POST', url: '/v1/agents/ceo/chat', headers: admin, payload: { content } });
    const lastAgentLine = async () => {
      await until(() => log.chat('ceo').some((m) => m.from === 'agent'));
      await until(() => !runner.isBusy('ceo'));
      return (
        log
          .chat('ceo')
          .filter((m) => m.from === 'agent')
          .at(-1)?.content ?? ''
      );
    };

    it('runs a local agent through Codex on Ollama, picking the best tool-capable model', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { provider: 'ollama' },
      });
      await say('hi local');
      const reply = await lastAgentLine();
      expect(reply).toContain('provider=ollama');
      expect(reply).toContain('model=gpt-oss:20b');
      await app.inject({
        method: 'PATCH',
        url: '/v1/agents/ceo',
        headers: admin,
        payload: { model: 'tiny:4b' },
      });
      await say('again');
      expect(await lastAgentLine()).toContain('model=tiny:4b');
    });

    it('switches a Claude agent to the fallback brain while the plan limit is reached', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/company',
        headers: admin,
        payload: { fallback: 'codex' },
      });
      hub.publish(
        log.append({
          source: 'claude_stream',
          kind: 'quota',
          agentId: 'ceo',
          data: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600 },
        }),
      );
      await say('still working?');
      expect(await lastAgentLine()).toMatch(/^You said: still working\? \[model=/); // the Codex fake
      expect(log.chat('ceo').some((m) => m.from === 'colleague' && m.content.includes('runs on Codex'))).toBe(
        true,
      );
    });

    it('finishes a turn on the fallback when Claude hits the limit midway', async () => {
      await app.inject({
        method: 'PATCH',
        url: '/v1/company',
        headers: admin,
        payload: { fallback: 'codex' },
      });
      await say('please hit-limit now');
      await until(() =>
        log
          .chat('ceo')
          .filter((m) => m.from === 'agent')
          .some((m) => m.content.includes('hit-limit')),
      );
      expect(log.state.quota?.status).toBe('rejected');
    });

    it('lists local models in the system info', async () => {
      const info = (await app.inject({ method: 'GET', url: '/v1/system', headers: admin })).json() as {
        ollama: { running: boolean; models: Array<{ id: string; tools: boolean }> };
      };
      expect(info.ollama.running).toBe(true);
      expect(info.ollama.models.map((m) => m.id)).toEqual(['tiny:4b', 'gpt-oss:20b']);
    });
  });

  describe('System 1 (fast local decisions)', () => {
    let ollama: import('node:http').Server;
    beforeEach(async () => {
      const { createServer } = await import('node:http');
      ollama = createServer((req, res) => {
        let body = '';
        req.on('data', (d) => (body += d));
        req.on('end', () => {
          res.setHeader('content-type', 'application/json');
          if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'judge:1b' }] }));
          if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion'] }));
          // /api/chat: risky for deletions, not_done when the employee only made a plan.
          const text = body;
          const verdict = text.includes('rm -rf')
            ? '{"choice":"risky","confidence":0.9,"reason":"deletes a folder"}'
            : text.includes('only a plan')
              ? '{"choice":"not_done","confidence":0.8,"reason":"it only planned"}'
              : text.includes('Command:')
                ? '{"choice":"safe","confidence":0.95,"reason":"reads files"}'
                : '{"choice":"done","confidence":0.9,"reason":"delivered"}';
          res.end(JSON.stringify({ message: { content: verdict } }));
        });
      });
      await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', () => r()));
      process.env.OFFIVELLE_OLLAMA_URL = `http://127.0.0.1:${(ollama.address() as import('node:net').AddressInfo).port}`;
    });
    afterEach(() => {
      ollama.close();
      delete process.env.OFFIVELLE_OLLAMA_URL;
    });
    const mode = (system1: string) =>
      app.inject({ method: 'PATCH', url: '/v1/company', headers: admin, payload: { system1 } });
    const hook = (command: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/runs/hook',
        headers: {
          ...host,
          authorization: `Bearer ${runner.tokens.issue({ agentId: 'ceo', runId: 'r', cwd: join(dir, 'workspaces', 'ceo') })}`,
        },
        payload: { tool_name: 'Bash', tool_input: { command } },
      });

    it('in active mode sends a command it finds risky to the owner (only ever stricter)', async () => {
      await mode('active');
      const waiting = hook('rm -rf src');
      await until(() => Object.values(log.state.approvals).some((a) => a.status === 'pending'));
      const ask = Object.values(log.state.approvals).find((a) => a.status === 'pending');
      expect(ask?.tool?.why).toContain('System 1 thinks');
      await app.inject({
        method: 'POST',
        url: `/v1/approvals/${ask?.id}`,
        headers: admin,
        payload: { decision: 'deny' },
      });
      expect((await waiting).json().hookSpecificOutput.permissionDecision).toBe('deny');
      // A command it finds safe runs at once.
      expect((await hook('ls -la')).json().hookSpecificOutput.permissionDecision).toBe('allow');
    });

    it('in shadow mode only watches: commands run, decisions are logged and can be rated', async () => {
      await mode('shadow');
      expect((await hook('rm -rf build')).json().hookSpecificOutput.permissionDecision).toBe('allow');
      await until(() => log.since(0).some((e) => e.kind === 'decision'));
      const list = (await app.inject({ method: 'GET', url: '/v1/decisions', headers: admin })).json() as {
        decisions: Array<{ id: string; choice: string; mode: string }>;
        stats: { total: number };
      };
      expect(list.decisions[0]).toMatchObject({ choice: 'risky', mode: 'shadow' });
      await app.inject({
        method: 'POST',
        url: `/v1/decisions/${list.decisions[0]?.id}/feedback`,
        headers: admin,
        payload: { agree: true },
      });
      const after = (await app.inject({ method: 'GET', url: '/v1/decisions', headers: admin })).json() as {
        stats: { rated: number; agreed: number };
      };
      expect(after.stats).toMatchObject({ rated: 1, agreed: 1 });
    });

    it('the owner tunes Reflex: which checks, how sure it must be, and a try-it box', async () => {
      const patch = (payload: Record<string, unknown>) =>
        app.inject({ method: 'PATCH', url: '/v1/company', headers: admin, payload });
      // It is 90% sure "rm -rf" is risky; with a 95% bar it may not act on that.
      expect(
        (await patch({ system1: 'active', system1Confidence: 0.95, system1WaitMs: 3000 })).statusCode,
      ).toBe(204);
      expect((await hook('rm -rf dist')).json().hookSpecificOutput.permissionDecision).toBe('allow');
      // Checking commands switched off: it isn't even asked.
      await patch({ system1Confidence: 0.7, system1Checks: ['done'] });
      const asked = log.since(0).filter((e) => e.kind === 'decision').length;
      expect((await hook('rm -rf dist')).json().hookSpecificOutput.permissionDecision).toBe('allow');
      expect(log.since(0).filter((e) => e.kind === 'decision').length).toBe(asked);
      // Try it, even while off: an answer, nothing recorded.
      await patch({ system1: 'off', system1Model: 'judge:1b' });
      const tried = await app.inject({
        method: 'POST',
        url: '/v1/system1/try',
        headers: admin,
        payload: { kind: 'risk', text: 'Command: rm -rf ~' },
      });
      expect(tried.json()).toMatchObject({ choice: 'risky', model: 'judge:1b' });
      expect(log.since(0).filter((e) => e.kind === 'decision').length).toBe(asked);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: '/v1/company',
            headers: admin,
            payload: { system1Confidence: 2 },
          })
        ).statusCode,
      ).toBe(400);
      const stats = (await app.inject({ method: 'GET', url: '/v1/decisions', headers: admin })).json() as {
        stats: { calibration: Array<{ from: number; rated: number }> };
      };
      expect(stats.stats.calibration.map((b) => b.from)).toEqual([0.5, 0.7, 0.8, 0.9]);
      const hands = (await app.inject({ method: 'GET', url: '/v1/hands', headers: admin })).json() as {
        hands: Array<{ id: string }>;
        status: Array<{ id: string; state: string }>;
      };
      expect(hands.status.find((h) => h.id === 'reflex')).toBeTruthy();
      expect(hands.hands.length).toBe(hands.status.length);
    }, 30_000); // waits for Reflex, and reads this Mac's hardware for Hands: slow on CI machines

    it('in active mode keeps an unfinished task from counting as done', async () => {
      await mode('active');
      const mia = (
        await app.inject({
          method: 'POST',
          url: '/v1/agents',
          headers: admin,
          payload: { name: 'Mia', departmentId: 'research', positionId: 'market-researcher' },
        })
      ).json() as { id: string };
      const task = (
        await app.inject({
          method: 'POST',
          url: '/v1/tasks',
          headers: admin,
          payload: { assigneeId: mia.id, title: 'Write the report', detail: 'only a plan' },
        })
      ).json() as { id: string };
      await until(() => ['done', 'failed'].includes(log.state.tasks[task.id]?.status ?? ''));
      expect(log.state.tasks[task.id]).toMatchObject({ status: 'failed' });
      expect(log.state.tasks[task.id]?.result).toContain('System 1 thinks');
    });
  });

  describe('Remote Control', () => {
    const say = (id: string, content: string) =>
      app.inject({ method: 'POST', url: `/v1/agents/${id}/chat`, headers: admin, payload: { content } });
    const hook = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/ingest/claude-hook',
        headers: { ...host, authorization: `Bearer ${tokens.ingest}`, 'x-offivelle-agent': 'ceo' },
        payload,
      });

    it('gives `offivelle remote` the same persona, abilities and hooks', async () => {
      const res = await app.inject({ method: 'POST', url: '/v1/agents/ceo/remote', headers: admin });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { name: string; cwd: string; args: string[] };
      expect(body.name).toBe('CEO · Offivelle Bots HQ');
      expect(body.args.slice(0, 2)).toEqual(['--remote-control', 'CEO · Offivelle Bots HQ']);
      expect(body.args).toContain('--restricted');
      expect(body.args).toContain('--append-system-prompt-file');
      const settings = JSON.parse(
        readFileSync(body.args[body.args.indexOf('--settings') + 1] as string, 'utf8'),
      );
      expect(settings.hooks.Stop[0].hooks[0].headers['X-Offivelle-Agent']).toBe('ceo');
      expect(
        (await app.inject({ method: 'POST', url: '/v1/agents/builder/remote', headers: admin })).statusCode,
      ).toBe(404);
    });

    it('mirrors the remote conversation into the chat and locks the in-world chat meanwhile', async () => {
      const config = join(dir, 'claude-config');
      process.env.CLAUDE_CONFIG_DIR = config;
      const transcript = join(config, 'projects', 'w', 's.jsonl');
      mkdirSync(join(config, 'projects', 'w'), { recursive: true });
      writeFileSync(
        transcript,
        [
          JSON.stringify({ type: 'user', message: { content: 'old question' } }),
          JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'old answer' }] } }),
          JSON.stringify({ type: 'user', message: { content: 'plan the launch' } }),
          JSON.stringify({
            type: 'assistant',
            message: { content: [{ type: 'text', text: 'Here is the plan.' }] },
          }),
        ].join('\n'),
      );

      await hook({ hook_event_name: 'SessionStart', session_id: 'remote-1' });
      expect(log.state.agents.ceo?.remote).toBe(true);
      expect(runner.session('ceo')).toBe('remote-1');
      expect((await say('ceo', 'hello?')).statusCode).toBe(409);

      await hook({ hook_event_name: 'UserPromptSubmit', session_id: 'remote-1', prompt: 'plan the launch' });
      await hook({ hook_event_name: 'Stop', session_id: 'remote-1', transcript_path: transcript });
      expect(log.chat('ceo').map((m) => `${m.from}:${m.content}`)).toEqual([
        'owner:plan the launch',
        'agent:Here is the plan.',
      ]);

      // Outside Claude's own folder: never read.
      await hook({ hook_event_name: 'Stop', session_id: 'remote-1', transcript_path: '/etc/passwd.jsonl' });
      expect(log.chat('ceo')).toHaveLength(2);

      await hook({ hook_event_name: 'SessionEnd', session_id: 'remote-1' });
      expect(log.state.agents.ceo?.remote).toBe(false);
      delete process.env.CLAUDE_CONFIG_DIR;
    });
  });
});

it('allows only the owner to acquire and equip appearances; browser ownership claims are rejected', async () => {
  const url = '/v1/appearance';
  const payload = { action: 'acquire', itemId: 'common-thread' };
  for (const headers of [host, { ...host, authorization: `Bearer ${tokens.ingest}` }]) {
    expect((await app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(401);
  }
  expect(
    (
      await app.inject({
        method: 'POST',
        url,
        headers: admin,
        payload: { ...payload, paid: true, owned: ['CommonThread_Purl'] },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await app.inject({
        method: 'POST',
        url,
        headers: admin,
        payload: { action: 'skin', itemId: 'CommonThread_Purl', agentId: 'ceo' },
      })
    ).statusCode,
  ).toBe(403);
  expect((await app.inject({ method: 'POST', url, headers: admin, payload })).statusCode).toBe(200);
  expect(
    (
      await app.inject({
        method: 'POST',
        url,
        headers: admin,
        payload: { action: 'collection', agentId: 'ceo', roomId: 'ceo' },
      })
    ).statusCode,
  ).toBe(200);
});

it('uses existing roles for shared office appearances', async () => {
  for (const role of ['viewer', 'member', 'manager', 'admin'] as const) {
    const invite = await app.inject({
      method: 'POST',
      url: '/v1/members',
      headers: admin,
      payload: { name: `Appearance ${role}`, role },
    });
    expect(invite.statusCode).toBe(201);
    const url = new URL(invite.json().link);
    const joined = await app.inject({ method: 'GET', url: `${url.pathname}${url.search}`, headers: host });
    const cookie = String(joined.headers['set-cookie']).split(';')[0];
    const result = await app.inject({
      method: 'POST',
      url: '/v1/appearance',
      headers: { ...host, cookie },
      payload: { action: 'room', itemId: 'realistic', roomId: 'ceo' },
    });
    expect(result.statusCode).toBe(role === 'admin' ? 200 : 403);
  }
});

describe('the morning briefing', () => {
  it('sums up what happened since a seq, or in the last hours, for viewers of the company', async () => {
    const since = log.seq;
    log.append({
      source: 'daemon',
      kind: 'task.state',
      agentId: 'ceo',
      taskId: 't1',
      data: {
        task: {
          id: 't1',
          title: 'Plan the launch',
          assigneeId: 'ceo',
          createdBy: 'owner',
          status: 'done',
          createdAt: 1,
          updatedAt: 2,
          result: 'The plan is in the vault.',
        },
      },
    });
    log.append({ source: 'daemon', kind: 'tool.started', agentId: 'ceo', tool: { name: 'Read' } });
    const res = await app.inject({ method: 'GET', url: `/v1/briefing?since=${since}`, headers: admin });
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b).toMatchObject({
      since,
      until: log.seq,
      doneCount: 1,
      failedCount: 0,
      done: [
        {
          taskId: 't1',
          title: 'Plan the launch',
          name: log.state.agents.ceo?.name,
          result: 'The plan is in the vault.',
        },
      ],
    });
    expect(b.sinceAt).toBeGreaterThan(0);
    // The last day reaches back to the start (everything here is from today), and includes the CEO's arrival.
    const day = (await app.inject({ method: 'GET', url: '/v1/briefing?hours=24', headers: admin })).json();
    expect(day.since).toBe(0);
    expect(day.hired.map((h: { agentId: string }) => h.agentId)).toContain('ceo');
    // Nothing new since now.
    const quiet = (
      await app.inject({ method: 'GET', url: `/v1/briefing?since=${log.seq}`, headers: admin })
    ).json();
    expect(quiet).toMatchObject({ sinceAt: null, doneCount: 0 });
    expect((await app.inject({ method: 'GET', url: '/v1/briefing', headers: host })).statusCode).toBe(401);
  });
});
