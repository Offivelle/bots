import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  AGENT_MODELS,
  BUILDER_AGENT_ID,
  Catalog,
  CompanySeed,
  type CreateAgent,
  type CreateDepartment,
  type Department,
  Floorplan,
  findPosition,
  OWNER,
  PHONE_APPROVAL_HOURS,
  type Room,
  type Slot,
  StarterJob,
  SYSTEM_AGENT_ID,
  type UpdateAgent,
  type UpdateCompany,
  type WorldChange,
} from '@offivelle/protocol';
import { here, paths, resourcesRoot } from '@offivelle/runtime';
import { annexRoom, defaultAccent, freeDesk, slugify, uniqueId } from '@offivelle/world-core';
import { checkSkin } from './appearance.ts';
import { brainKey } from './brain-keys.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';

const readJson = (rel: string) => JSON.parse(readFileSync(join(resourcesRoot(), rel), 'utf8'));

export const floorplan: Floorplan = Floorplan.parse(readJson('assets-src/floorplan/office.floorplan.json'));
export const catalog: Catalog = Catalog.parse(readJson('world/catalog.json'));
/** First jobs the CEO can finish in one quick turn (the first-run screens offer them). */
export const starterJobs: StarterJob[] = StarterJob.array().parse(readJson('world/starter-jobs.json'));
const seed: CompanySeed = CompanySeed.parse(readJson('world/seed/default-company.json'));
const baseRooms = new Map(floorplan.rooms.map((r) => [r.id, r]));

/** The CEO is employee #1: created on first start, sits in the CEO Office. */
export const CEO_AGENT_ID = 'ceo';
const CEO_POSITION = 'ceo';
const CEO_DESK = 'ceo-1';

/** A Claude alias ("opus" — always the newest) or a full model id ("claude-opus-5-5"). */
export function isClaudeModel(model: string): boolean {
  return model in AGENT_MODELS || /^claude-[a-z0-9][\w.-]*$/.test(model);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function change(log: EventLog, hub: Hub, c: WorldChange, text?: string) {
  hub.publish(
    log.append({
      source: 'daemon',
      kind: 'world.changed',
      agentId: SYSTEM_AGENT_ID,
      text,
      data: { change: c },
    }),
  );
}

function roomById(log: EventLog, id: string): Room | undefined {
  return baseRooms.get(id) ?? log.state.customRooms[id];
}

/** All rooms a department works in: its primary room plus any overflow rooms. */
function roomsOf(log: EventLog, dept: Department): Room[] {
  const rooms: Room[] = [];
  const primary = roomById(log, dept.roomId);
  if (primary) rooms.push(primary);
  for (const r of [...baseRooms.values(), ...Object.values(log.state.customRooms)]) {
    if (r.departmentId === dept.id && r.id !== dept.roomId) rooms.push(r);
  }
  return rooms;
}

function takenRoomOrDept(log: EventLog) {
  return (x: string) => baseRooms.has(x) || !!log.state.departments[x] || !!log.state.customRooms[x];
}

/** Grow the building: a new room west along the corridor, for `dept`. */
function buildRoom(
  log: EventLog,
  hub: Hub,
  id: string,
  name: string,
  accent: string,
  departmentId: string,
): Room {
  const index = Object.keys(log.state.customRooms).length;
  const room = { ...annexRoom(index, id, name, accent, floorplan), departmentId };
  change(log, hub, { op: 'room.upsert', room }, `built a new room: ${name}`);
  return room;
}

/** First start (and upgrades): default departments, company name and the CEO. */
export function seedCompany(log: EventLog, hub: Hub): void {
  for (const department of seed.departments) {
    if (!log.state.departments[department.id]) change(log, hub, { op: 'department.upsert', department });
  }
  const company = log.state.company;
  if (!company.onboarded && company.name === 'My Company') {
    change(log, hub, { op: 'company.update', company: { name: seed.company.name } });
  }
  const hasCeo = Object.values(log.state.agents).some((a) => a.positionId === CEO_POSITION);
  if (!hasCeo) {
    const ceo = findPosition(catalog, 'executive', CEO_POSITION);
    hub.publish(
      log.append({
        source: 'daemon',
        kind: 'agent.registered',
        agentId: uniqueId(CEO_AGENT_ID, (x) => !!log.state.agents[x]),
        data: {
          name: 'CEO',
          role: ceo?.position.title ?? 'Chief Executive Officer',
          kind: 'managed',
          provider: 'claude',
          departmentId: 'executive',
          homeRoomId: 'ceo',
          deskSlotId: CEO_DESK,
          positionId: CEO_POSITION,
        },
      }),
    );
  }
}

/** Open a catalog department the first time someone is hired into it: it gets its own room. */
export function ensureDepartment(log: EventLog, hub: Hub, departmentId: string): Department {
  const existing = log.state.departments[departmentId];
  if (existing) return existing;
  const entry = catalog.departments.find((d) => d.id === departmentId);
  if (!entry) throw new HttpError(404, `unknown department "${departmentId}"`);
  const roomId = uniqueId(entry.id, takenRoomOrDept(log));
  buildRoom(log, hub, roomId, entry.name, entry.accent, entry.id);
  const department: Department = {
    id: entry.id,
    name: entry.name,
    kind: 'team',
    accent: entry.accent,
    roomId,
    charter: entry.charter,
  };
  change(log, hub, { op: 'department.upsert', department }, `opened the ${entry.name} department`);
  return department;
}

/** A free desk in the department — building an overflow room ("Engineering 2") when all are taken. */
function deskFor(log: EventLog, hub: Hub, dept: Department): { room: Room; desk: Slot } {
  for (const room of roomsOf(log, dept)) {
    const desk = freeDesk(room, log.state.agents);
    if (desk) return { room, desk };
  }
  const n = roomsOf(log, dept).length + 1;
  const room = buildRoom(
    log,
    hub,
    uniqueId(`${dept.id}-${n}`, takenRoomOrDept(log)),
    `${dept.name} ${n}`,
    dept.accent,
    dept.id,
  );
  const desk = freeDesk(room, log.state.agents);
  if (!desk) throw new HttpError(500, 'new room has no desks');
  return { room, desk };
}

export function createDepartment(
  log: EventLog,
  hub: Hub,
  input: CreateDepartment,
): { department: Department; room: Room } {
  const id = uniqueId(slugify(input.name), takenRoomOrDept(log));
  const accent = input.accent ?? defaultAccent(Object.keys(log.state.customRooms).length);
  const room = buildRoom(log, hub, id, input.name, accent, id);
  const department: Department = {
    id,
    name: input.name,
    kind: 'team',
    accent,
    roomId: id,
    ...(input.charter ? { charter: input.charter } : {}),
  };
  change(log, hub, { op: 'department.upsert', department }, `opened the ${input.name} department`);
  return { department, room };
}

/**
 * Checks a hire before it happens (also used when the CEO asks to hire, so it learns of
 * mistakes right away instead of after the owner approves). Returns the role title.
 */
export function checkHire(log: EventLog, input: CreateAgent): string {
  const known =
    !!log.state.departments[input.departmentId] ||
    catalog.departments.some((d) => d.id === input.departmentId);
  if (!known) throw new HttpError(404, `unknown department "${input.departmentId}"`);
  let role = input.role;
  if (input.positionId) {
    const found = findPosition(catalog, input.departmentId, input.positionId);
    if (!found)
      throw new HttpError(400, `"${input.positionId}" is not a position in "${input.departmentId}"`);
    role ??= found.position.title;
    if (
      input.positionId === CEO_POSITION &&
      Object.values(log.state.agents).some((a) => a.positionId === CEO_POSITION)
    ) {
      throw new HttpError(409, 'you already have a CEO');
    }
  }
  if (input.provider === 'claude' && input.model && !isClaudeModel(input.model)) {
    throw new HttpError(
      400,
      `"${input.model}" is not a Claude model — use an alias (${Object.keys(AGENT_MODELS).join(', ')}) or a model id like claude-opus-5-5`,
    );
  }
  if (!role) throw new HttpError(400, 'choose a position (or give a role)');
  return role;
}

export function createAgent(
  log: EventLog,
  hub: Hub,
  input: CreateAgent,
): { id: string; deskSlotId: string; roomId: string } {
  checkSkin(log.state.appearance, input.appearance);
  const role = checkHire(log, input);
  const dept = ensureDepartment(log, hub, input.departmentId);
  const { room, desk } = deskFor(log, hub, dept);
  const id = uniqueId(
    slugify(input.name),
    (x) => !!log.state.agents[x] || x === BUILDER_AGENT_ID || x === SYSTEM_AGENT_ID || x === OWNER,
  );
  hub.publish(
    log.append({
      source: 'user',
      kind: 'agent.registered',
      agentId: id,
      data: {
        name: input.name,
        role,
        kind: 'managed',
        provider: input.provider,
        departmentId: dept.id,
        homeRoomId: room.id,
        deskSlotId: desk.id,
        ...(input.positionId ? { positionId: input.positionId } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.effort ? { effort: input.effort } : {}),
        ...(input.toolTier ? { toolTier: input.toolTier } : {}),
        ...(input.instructions ? { instructions: input.instructions } : {}),
        ...(input.appearance ? { appearance: input.appearance } : {}),
      },
    }),
  );
  return { id, deskSlotId: desk.id, roomId: room.id };
}

export function updateAgent(log: EventLog, hub: Hub, id: string, patch: UpdateAgent): void {
  const agent = log.state.agents[id];
  if (!agent) throw new HttpError(404, `unknown agent "${id}"`);
  checkSkin(log.state.appearance, patch.appearance);
  const next = { ...patch };
  if (next.provider && next.provider !== agent.provider) {
    if (agent.kind !== 'managed') throw new HttpError(400, `${agent.name} runs outside Offivelle Bots`);
    // Model names differ per brain: switching starts from that brain's defaults.
    next.model ??= 'default';
    next.effort ??= 'default';
  }
  // Ollama and Offivelle Cluster name their models differently: switching starts from the default.
  if (next.engine && next.engine !== (agent.engine ?? 'ollama')) next.model ??= 'default';
  if (next.project) {
    const repo = next.project.replace(/^~(?=\/|$)/, homedir());
    if (!isAbsolute(repo)) throw new HttpError(400, 'give the full path of the project folder');
    if (!existsSync(join(repo, '.git'))) throw new HttpError(400, `${repo} is not a git repository`);
    if (repo.startsWith(paths().home))
      throw new HttpError(400, "that's inside Offivelle Bots' own data folder");
    next.project = repo;
  }
  const provider = next.provider ?? agent.provider;
  const model = next.model ?? agent.model;
  if (provider === 'claude' && model && !isClaudeModel(model)) {
    throw new HttpError(
      400,
      `"${model}" is not a Claude model — use an alias (${Object.keys(AGENT_MODELS).join(', ')}) or a model id like claude-opus-5-5`,
    );
  }
  hub.publish(log.append({ source: 'user', kind: 'agent.updated', agentId: id, data: next }));
}

export function updateCompany(log: EventLog, hub: Hub, patch: UpdateCompany): void {
  const before = log.state.company;
  const notes: string[] = [];
  if (patch.name !== undefined && patch.name !== before.name)
    notes.push(`renamed the company to ${patch.name}`);
  if (patch.mission !== undefined && patch.mission !== (before.mission ?? ''))
    notes.push('updated what the company does');
  if (patch.onboarded && !before.onboarded) notes.push('finished setting up the company');
  if (patch.dream !== undefined && patch.dream !== !!before.dream) {
    notes.push(
      patch.dream ? 'turned on the nightly memory tidy-up' : 'turned off the nightly memory tidy-up',
    );
  }
  if (patch.fallback !== undefined && patch.fallback !== (before.fallback ?? 'none')) {
    notes.push(
      patch.fallback === 'none'
        ? 'agents wait when the Claude plan limit is reached'
        : `agents switch to ${patch.fallback === 'codex' ? 'Codex' : 'a local model'} when the Claude plan limit is reached`,
    );
  }
  if (patch.dailyBudgetUsd !== undefined && patch.dailyBudgetUsd !== (before.dailyBudgetUsd ?? 0)) {
    notes.push(
      patch.dailyBudgetUsd > 0
        ? `set the daily budget to $${patch.dailyBudgetUsd}`
        : 'removed the daily budget',
    );
  }
  if (patch.billing) {
    for (const brain of ['claude', 'codex'] as const) {
      const want = patch.billing[brain];
      if (!want || want === (before.billing?.[brain] ?? 'plan')) continue;
      const label = brain === 'claude' ? 'Claude' : 'Codex';
      if (want === 'api') {
        if (!brainKey(brain === 'claude' ? 'anthropic' : 'openai')) {
          throw new HttpError(400, `Add your ${brain === 'claude' ? 'Anthropic' : 'OpenAI'} API key first`);
        }
        const budget = patch.dailyBudgetUsd ?? before.dailyBudgetUsd ?? 0;
        if (budget <= 0)
          throw new HttpError(400, 'Set a daily budget first — with an API key every turn costs real money');
        notes.push(`${label} now uses your API key (billed per use; $${budget}/day is a hard limit)`);
      } else {
        notes.push(`${label} uses your plan again`);
      }
    }
  }
  if (
    patch.phoneApprovalHours !== undefined &&
    patch.phoneApprovalHours !== (before.phoneApprovalHours ?? PHONE_APPROVAL_HOURS)
  ) {
    notes.push(`buttons on the phone can approve for ${patch.phoneApprovalHours} hours`);
  }
  if (
    patch.phoneConfirmHighRisk !== undefined &&
    patch.phoneConfirmHighRisk !== (before.phoneConfirmHighRisk ?? true)
  ) {
    notes.push(
      patch.phoneConfirmHighRisk
        ? here('high-risk requests approved on the phone wait for the Mac')
        : 'high-risk requests can be approved on the phone alone',
    );
  }
  // An API key always comes with a daily budget (a hard limit in real dollars).
  const nextBilling = { ...(before.billing ?? {}), ...(patch.billing ?? {}) };
  const nextBudget = patch.dailyBudgetUsd ?? before.dailyBudgetUsd ?? 0;
  if ((nextBilling.claude === 'api' || nextBilling.codex === 'api') && nextBudget <= 0) {
    throw new HttpError(400, 'An API key needs a daily budget — switch back to your plan to remove it');
  }
  const merged = patch.billing
    ? { ...patch, billing: { ...(before.billing ?? {}), ...patch.billing } }
    : patch;
  change(log, hub, { op: 'company.update', company: merged }, notes.join(' · ') || 'updated company details');
}
