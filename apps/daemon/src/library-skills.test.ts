import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstalledItem, InstallPlan } from '@offivelle/protocol';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedCompany } from './company.ts';
import { EventLog } from './event-log.ts';
import { Hub } from './hub.ts';
import { AgentRunner } from './runner.ts';
import { buildServer } from './server.ts';

/** Skills from the Library, from the "before you install" sheet to an agent's own folder and instructions. */

const FAKE_CLAUDE = join(import.meta.dirname, '..', 'test', 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, '..', 'test', 'fake-codex.mjs');
const tokens = { admin: 'admin-token-for-tests-123456', ingest: 'ingest-token-for-tests-123456' };
const host = { host: '127.0.0.1:7430' };
const admin = { ...host, authorization: `Bearer ${tokens.admin}` };
const ID = 'offivelle.skill-page-check';

let dir: string;
let log: EventLog;
let hub: Hub;
let app: FastifyInstance;
let runner: AgentRunner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-skills-'));
  process.env.OFFIVELLE_HOME = dir;
  process.env.CODEX_HOME = join(dir, 'codex-home');
  delete process.env.OFFIVELLE_RESOURCES;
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

describe('skills from the Library', () => {
  it('shows what a skill does before installing, and gives it to the agents the owner chose', async () => {
    const inspected = await app.inject({
      method: 'POST',
      url: '/v1/library/inspect',
      headers: admin,
      payload: { catalogId: ID },
    });
    expect(inspected.statusCode, inspected.body).toBe(200);
    const plan = inspected.json() as InstallPlan;
    expect(plan.steps[0]).toContain('Teaches your agents the skill “page-check”');
    expect(plan.steps).toContain('Installing runs nothing');
    expect(plan.warnings.join('\n')).toContain('only from people you trust');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/library/install',
      headers: admin,
      payload: { planId: plan.planId, settings: { agents: ['ceo'] } },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((res.json() as InstalledItem).status).toBe('ready');

    // The CEO has it: a copy in its own folder, and one line in its instructions (not the whole text).
    const ceo = runner.prepare('ceo');
    const copy = join(ceo.home, 'skills', 'page-check', 'SKILL.md');
    expect(readFileSync(copy, 'utf8')).toContain('# Page check');
    expect(ceo.persona).toContain('## Skills you have');
    expect(ceo.persona).toContain(
      '- page-check: Check a web page you made before telling the owner it is ready.',
    );
    expect(ceo.persona).toContain('(skills/page-check/SKILL.md)');
    expect(ceo.persona).not.toContain('It opens and holds together');

    // Someone it was not shared with has neither.
    await app.inject({
      method: 'POST',
      url: '/v1/agents',
      headers: admin,
      payload: { name: 'Sam', departmentId: 'engineering', positionId: 'software-engineer' },
    });
    const sam = Object.values(log.state.agents).find((a) => a.name === 'Sam');
    const other = runner.prepare(sam?.id ?? '');
    expect(other.persona).not.toContain('Skills you have');
    expect(existsSync(join(other.home, 'skills', 'page-check'))).toBe(false);

    // Taken away again: gone from the CEO's folder and instructions at its next job.
    const gone = await app.inject({ method: 'DELETE', url: `/v1/library/${ID}`, headers: admin });
    expect(gone.statusCode, gone.body).toBeLessThan(300);
    const after = runner.prepare('ceo');
    expect(after.persona).not.toContain('Skills you have');
    expect(existsSync(copy)).toBe(false);
  });
});
