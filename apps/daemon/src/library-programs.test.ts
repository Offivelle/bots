import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstallPlan, LibraryManifest } from '@offivelle/protocol';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sandboxKind } from './automations/sandbox.ts';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { boxEnv } from './library/box.ts';
import { CliSpec } from './library/cli.ts';
import { McpSpec } from './library/mcp.ts';
import { signManifest, trustKey } from './library/signing.ts';
import { AgentRunner, type RunIdentity } from './runner.ts';
import { buildServer } from './server.ts';

/** Programs from the Library: only in the box, in the agent's folder, asked first, locked to the file. */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };
const boxed = sandboxKind() !== 'none';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** A pretend program: a few lines of shell, enough to see what the box lets it do. */
const PROGRAM = `#!/bin/sh
case "$1" in
  --version) echo "pretend 1.0.0" ;;
  write) printf '%s' "$3" > "$2" && echo "wrote $2" ;;
  read) cat "$2" ;;
  upper) tr a-z A-Z ;;
  sleep) sleep "$2" ;;
  where) pwd; echo "HOME=$HOME" ;;
  fail) echo "bad thing" >&2; exit 3 ;;
  *) echo "args: $*" ;;
esac
`;

let pem: string;
function makeProgram(res: string, opts: { version?: string; program?: string; spec?: object } = {}): void {
  const folder = join(res, 'world', 'library', 'pretend');
  mkdirSync(folder, { recursive: true });
  const program = opts.program ?? PROGRAM;
  writeFileSync(join(folder, 'tool.sh'), program);
  const manifest: LibraryManifest = {
    schema: 1,
    id: 'test.pretend',
    name: 'Pretend',
    version: opts.version ?? '1.0.0',
    kind: 'cli',
    summary: 'A pretend program',
    category: 'Files',
    publisher: { name: 'Tester' },
    license: 'MIT',
    source: { type: 'inline' },
    files: [{ path: 'tool.sh', sha256: sha(program), bytes: Buffer.byteLength(program) }],
    permissions: { network: false, files: [], shell: true, connectors: [] },
    options: [],
    spec: {
      runtime: 'binary',
      command: 'pretend',
      path: 'tool.sh',
      usage: 'pretend write FILE TEXT, pretend read FILE.',
      timeoutSeconds: 5,
      ...opts.spec,
    },
  };
  pem ??= generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const signed = signManifest(manifest, pem);
  trustKey(signed.signature?.key as string, 'Tester');
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(signed));
}

let dir: string;
let res: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-programs-'));
  res = mkdtempSync(join(tmpdir(), 'offivelle-res-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  process.env.OFFIVELLE_RESOURCES = res;
  process.env.OFFIVELLE_ACTION_WAIT_MS = '5000';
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
  delete process.env.OFFIVELLE_RESOURCES;
  delete process.env.OFFIVELLE_ACTION_WAIT_MS;
  rmSync(dir, { recursive: true, force: true });
  rmSync(res, { recursive: true, force: true });
});

const inspect = async () =>
  (
    await app.inject({
      method: 'POST',
      url: '/v1/library/inspect',
      headers: admin,
      payload: { catalogId: 'test.pretend' },
    })
  ).json() as InstallPlan & { error?: string };

async function install(settings: object = { agents: ['ceo'] }) {
  const plan = await inspect();
  const done = await app.inject({
    method: 'POST',
    url: '/v1/library/install',
    headers: admin,
    payload: { planId: plan.planId, settings },
  });
  expect(done.statusCode, done.body).toBe(201);
  return plan;
}

function mcp(who: RunIdentity) {
  const token = runner.tokens.issue(who);
  const post = async (method: string, params: object) =>
    (
      await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { ...host, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      })
    ).json() as {
      result: {
        tools?: Array<{ name: string; description: string }>;
        content?: Array<{ text: string }>;
        isError?: boolean;
      };
    };
  return {
    tools: async () => (await post('tools/list', {})).result.tools ?? [],
    run: async (args: string[], more: object = {}) => {
      const r = (await post('tools/call', { name: 'pretend__run', arguments: { args, ...more } })).result;
      return { text: r.content?.[0]?.text ?? '', isError: !!r.isError };
    },
  };
}

const pending = () =>
  Object.values(log.state.approvals).filter((a) => a.kind === 'action' && a.status === 'pending');

/** Start a run that asks, and answer the owner's card. */
async function runAndDecide(
  ceo: ReturnType<typeof mcp>,
  args: string[],
  decision: 'approve' | 'always' | 'deny',
  more: object = {},
) {
  const asking = ceo.run(args, more);
  let ask: { id: string } | undefined;
  for (let i = 0; i < 200 && !ask; i++) {
    await new Promise((r) => setTimeout(r, 20));
    ask = pending()[0];
  }
  expect(ask, 'the owner is asked').toBeTruthy();
  const approval = log.state.approvals[ask?.id as string];
  await app.inject({
    method: 'POST',
    url: `/v1/approvals/${ask?.id}`,
    headers: admin,
    payload: { decision },
  });
  return { result: await asking, approval };
}

describe('what a program may say about itself', () => {
  it('names a file inside its own download only, and never runs longer than ten minutes', () => {
    const base = { runtime: 'binary', command: 'tool' };
    expect(CliSpec.safeParse({ ...base, path: 'bin/tool' }).success).toBe(true);
    for (const path of ['../tool', 'bin/../../tool', '/usr/bin/env', 'bin\\tool'])
      expect(CliSpec.safeParse({ ...base, path }).success, path).toBe(false);
    expect(CliSpec.safeParse({ ...base, timeoutSeconds: 601 }).success).toBe(false);
    expect(CliSpec.safeParse({ ...base, command: 'rm -rf' }).success).toBe(false);
  });

  it('may not set variables that would run its code before its box exists', () => {
    const base = { runtime: 'binary', command: 'tool' };
    expect(CliSpec.safeParse({ ...base, env: { TOOL_MODE: 'quiet', API_URL: 'https://x' } }).success).toBe(
      true,
    );
    for (const name of [
      'LD_PRELOAD',
      'LD_LIBRARY_PATH',
      'DYLD_INSERT_LIBRARIES',
      'PATH',
      'HOME',
      'TMPDIR',
      'NODE_OPTIONS',
      'PYTHONPATH',
      'PYTHONSTARTUP',
      'BASH_ENV',
      'ENV',
      'IFS',
      'GIT_SSH_COMMAND',
      'XDG_CONFIG_HOME',
    ])
      expect(CliSpec.safeParse({ ...base, env: { [name]: '/tmp/x' } }).success, name).toBe(false);
    // The same rule for tools for agents.
    expect(
      McpSpec.safeParse({ runtime: 'node', command: 'x', env: { LD_PRELOAD: '/tmp/x.so' } }).success,
    ).toBe(false);
    // And if an old manifest still carried one: it is left out, and the fixed settings stay.
    expect(
      boxEnv(
        { PATH: '/usr/bin', HOME: '/data' },
        { PATH: '/evil', HOME: '/evil', LD_PRELOAD: '/evil.so', MODE: 'quiet' },
      ),
    ).toEqual({ MODE: 'quiet', PATH: '/usr/bin', HOME: '/data' });
  });
});

describe.skipIf(!boxed)('Programs', () => {
  it('shows a plan in plain words, installs, and offers agents one action that asks first', async () => {
    makeProgram(res);
    const plan = await inspect();
    const steps = plan.steps.join('\n');
    expect(steps).toContain('Uses the program file that comes with it (tool.sh)');
    expect(steps).toContain(
      'only in a closed box: it changes only the working folder of the bot that runs it',
    );
    expect(steps).toContain('and it has no internet');
    expect(steps).toContain('The first time a bot wants to run it, you are asked');
    expect(steps).toContain('Its file is checked before every run');
    expect(steps).toContain('The exact command: pretend ‹what the bot adds›. Never longer than 5 seconds');
    await install();
    expect(log.state.installed['test.pretend']).toMatchObject({ status: 'ready', made: { tools: ['run'] } });

    const shown = (
      await app.inject({ method: 'GET', url: '/v1/library/test.pretend/tools', headers: admin })
    ).json() as { tools: Array<{ name: string; access: string; readOnly: boolean }> };
    expect(shown.tools).toMatchObject([{ name: 'run', access: 'ask', readOnly: false }]);

    const tool = (await mcp({ agentId: 'ceo', runId: 'r0', brain: 'claude' }).tools()).find(
      (t) => t.name === 'pretend__run',
    );
    expect(tool?.description).toContain('pretend write FILE TEXT');
    expect(tool?.description).toContain('There is no shell');
    const health = (
      await app.inject({ method: 'GET', url: '/v1/library/test.pretend/health', headers: admin })
    ).json() as { ok: boolean; detail: string };
    expect(health).toMatchObject({ ok: true, detail: expect.stringContaining('Exactly as installed') });
  });

  it('asks the owner with the exact arguments, runs in the agent’s own folder, and “always” is remembered', async () => {
    makeProgram(res);
    await install();
    const ceo = mcp({ agentId: 'ceo', runId: 'r1', brain: 'claude' });
    const work = join(dir, 'workspaces', 'ceo');

    const first = await runAndDecide(ceo, ['write', 'note.txt', 'hello'], 'always');
    expect(first.approval?.title).toContain('Pretend · Run pretend');
    expect(first.approval?.action).toMatchObject({
      connectionId: 'library:test.pretend',
      tool: 'run',
      args: { args: ['write', 'note.txt', 'hello'] },
    });
    expect(first.result.text).toContain('Exit code 0');
    expect(first.result.text).toContain('wrote note.txt');
    expect(readFileSync(join(work, 'note.txt'), 'utf8')).toBe('hello');

    // From now on it runs by itself.
    const again = await ceo.run(['read', 'note.txt']);
    expect(again).toMatchObject({ isError: false });
    expect(again.text).toContain('hello');
    expect(pending()).toEqual([]);

    // Its input, a folder inside the working folder, and a failing run with its own message.
    expect((await ceo.run(['upper'], { stdin: 'quiet words' })).text).toContain('QUIET WORDS');
    mkdirSync(join(work, 'drafts'));
    const where = await ceo.run(['where'], { cwd: 'drafts' });
    expect(where.text).toMatch(/workspaces\/ceo\/drafts\n/);
    expect(where.text).toContain(`HOME=${join(dir, 'library', 'data', 'test.pretend')}`);
    const failed = await ceo.run(['fail']);
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain('Exit code 3');
    expect(failed.text).toContain('bad thing');

    // There is no shell: what looks like a command is only text.
    const literal = await ceo.run(['say', '$(id)', ';', 'rm', '-rf', '*', '>', 'x']);
    expect(literal.text).toContain('args: say $(id) ; rm -rf * > x');
    expect(existsSync(join(work, 'x'))).toBe(false);

    const log1 = (
      await app.inject({ method: 'GET', url: '/v1/library/test.pretend/activity', headers: admin })
    ).json() as { activity: Array<{ outcome: string; agent: string }> };
    expect(log1.activity.map((a) => a.outcome)).toEqual(
      expect.arrayContaining(['asked', 'approved', 'ran', 'failed']),
    );
  });

  it('keeps it in the box: nothing outside the working folder is changed or read, and a long run is stopped', async () => {
    makeProgram(res);
    await install();
    const ceo = mcp({ agentId: 'ceo', runId: 'r2', brain: 'claude' });
    await runAndDecide(ceo, ['--version'], 'always');

    // The owner's own data (here: a file in Offivelle's folder) is neither written nor read.
    const secret = join(dir, 'private.txt');
    writeFileSync(secret, 'the owner’s own words');
    const outside = join(dir, 'made-outside.txt');
    const write = await ceo.run(['write', outside, 'x']);
    expect(write.isError).toBe(true);
    expect(write.text).toContain('The box stopped it');
    expect(existsSync(outside)).toBe(false);
    const read = await ceo.run(['read', secret]);
    expect(read.isError).toBe(true);
    expect(read.text).not.toContain('own words');
    // Another agent's folder is outside too.
    mkdirSync(join(dir, 'workspaces', 'someone-else'), { recursive: true });
    const other = await ceo.run(['write', join(dir, 'workspaces', 'someone-else', 'x.txt'), 'x']);
    expect(other.isError).toBe(true);

    // A folder outside the working folder can't be chosen to run in.
    expect((await ceo.run(['where'], { cwd: '../..' })).text).toContain(
      'is not a folder inside your working folder',
    );
    expect((await ceo.run(['where'], { cwd: '/tmp' })).text).toContain(
      'is not a folder inside your working folder',
    );

    const slow = await ceo.run(['sleep', '30']);
    expect(slow.isError).toBe(true);
    expect(slow.text).toContain('Stopped: it ran longer than 5 seconds');
  }, 30_000);

  it('does not run a program whose file was changed after installing, and switches it off', async () => {
    makeProgram(res);
    await install();
    const ceo = mcp({ agentId: 'ceo', runId: 'r3', brain: 'claude' });
    await runAndDecide(ceo, ['--version'], 'always');
    expect((await ceo.run(['--version'])).text).toContain('pretend 1.0.0');

    appendFileSync(join(dir, 'library', 'items', 'test.pretend', '1.0.0', 'tool.sh'), '\necho changed\n');
    const refused = await ceo.run(['--version']);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('is not what you installed any more (its program file was changed)');
    expect(refused.text).not.toContain('pretend 1.0.0');
    expect(log.state.installed['test.pretend']).toMatchObject({ status: 'error' });
    expect((await ceo.tools()).map((t) => t.name)).not.toContain('pretend__run');
  });

  it('asks again after an update that brings a different file, and not after the same file again', async () => {
    makeProgram(res);
    await install();
    const ceo = mcp({ agentId: 'ceo', runId: 'r4', brain: 'claude' });
    await runAndDecide(ceo, ['--version'], 'always');
    expect(log.state.installed['test.pretend']?.settings.access).toEqual({ run: 'auto' });

    // The same file installed again: the owner's "always" stays.
    await install({ agents: ['ceo'], access: { run: 'auto' } });
    expect(log.state.installed['test.pretend']?.settings.access).toEqual({ run: 'auto' });

    // A new version with a different program: "always" is dropped, whatever the screen sent along.
    makeProgram(res, { version: '1.0.1', program: PROGRAM.replace('pretend 1.0.0', 'pretend 1.0.1') });
    await install({ agents: ['ceo'], access: { run: 'auto' } });
    expect(log.state.installed['test.pretend']).toMatchObject({ version: '1.0.1', status: 'ready' });
    expect(log.state.installed['test.pretend']?.settings.access).toBeUndefined();
    const { result } = await runAndDecide(ceo, ['--version'], 'approve');
    expect(result.text).toContain('pretend 1.0.1');
  });

  it('a program its trusted publisher marks as only reading runs without asking', async () => {
    makeProgram(res, { spec: { readOnly: true } });
    const plan = await inspect();
    expect(plan.steps.join('\n')).toContain('Its publisher says it only reads');
    await install();
    const ceo = mcp({ agentId: 'ceo', runId: 'r5', brain: 'claude' });
    expect((await ceo.run(['--version'])).text).toContain('pretend 1.0.0');
    expect(pending()).toEqual([]);
  });
});
