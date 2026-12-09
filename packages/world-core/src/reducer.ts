import {
  type AgentEvent,
  type AgentProfile,
  type AgentState,
  Approval,
  initialAppearance,
  libraryId,
  SYSTEM_AGENT_ID,
  Task,
  WorldChange,
  type WorldState,
} from '@offivelle/protocol';

export function initialWorldState(): WorldState {
  return {
    v: 1,
    seq: 0,
    lastEventAt: 0,
    company: { name: 'My Company', onboarded: false },
    appearance: initialAppearance(),
    agents: {},
    departments: {},
    customRooms: {},
    madeProps: {},
    connections: {},
    automations: {},
    installed: {},
    members: {},
    killswitch: false,
    paused: false,
    totals: { costUsd: 0, tools: 0 },
    tasks: {},
    approvals: {},
    today: { date: '', costUsd: 0, inTok: 0, outTok: 0, turns: 0 },
  };
}

/** UTC day of a timestamp, e.g. "2026-10-06" (deterministic for replay). */
export function dayOf(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/** Fills fields added after a snapshot was written, so old snapshots keep loading. */
export function migrateState(state: Partial<WorldState>): WorldState {
  const next = { ...initialWorldState(), ...state };
  next.appearance = { ...initialAppearance(), ...next.appearance };
  // Older versions let world notices create a "system" person.
  if (next.agents[SYSTEM_AGENT_ID]) {
    const { [SYSTEM_AGENT_ID]: _system, ...agents } = next.agents;
    next.agents = agents;
  }
  return next;
}

function applyChange(state: WorldState, ev: AgentEvent): WorldState {
  const parsed = WorldChange.safeParse(ev.data?.change);
  if (!parsed.success) return state;
  const change = parsed.data;
  switch (change.op) {
    case 'appearance.update': {
      const agents = { ...state.agents };
      for (const dressed of [...(change.agent ? [change.agent] : []), ...(change.agents ?? [])]) {
        const agent = agents[dressed.id];
        if (agent) agents[dressed.id] = { ...agent, appearance: dressed.skin };
      }
      return { ...state, appearance: change.appearance, agents };
    }
    case 'department.upsert':
      return { ...state, departments: { ...state.departments, [change.department.id]: change.department } };
    case 'room.upsert':
      return { ...state, customRooms: { ...state.customRooms, [change.room.id]: change.room } };
    case 'company.update':
      return { ...state, company: { ...state.company, ...change.company } };
    case 'room.remove': {
      const { [change.roomId]: _removed, ...rest } = state.customRooms;
      return { ...state, customRooms: rest };
    }
    case 'prop.upsert':
      return { ...state, madeProps: { ...state.madeProps, [change.prop.id]: change.prop } };
    case 'prop.remove': {
      const { [change.propId]: _gone, ...rest } = state.madeProps;
      return { ...state, madeProps: rest };
    }
    case 'connection.upsert':
      return { ...state, connections: { ...state.connections, [change.connection.id]: change.connection } };
    case 'connection.remove': {
      const { [change.connectionId]: _gone, ...rest } = state.connections;
      return { ...state, connections: rest };
    }
    case 'automation.upsert':
      return { ...state, automations: { ...state.automations, [change.automation.id]: change.automation } };
    case 'automation.remove': {
      const { [change.automationId]: _gone, ...rest } = state.automations;
      return { ...state, automations: rest };
    }
    case 'library.upsert': {
      const item = { ...change.item, id: libraryId(change.item.id) };
      return { ...state, installed: { ...state.installed, [item.id]: item } };
    }
    case 'library.remove': {
      const { [libraryId(change.itemId)]: _gone, ...rest } = state.installed;
      return { ...state, installed: rest };
    }
    case 'member.upsert':
      return { ...state, members: { ...state.members, [change.member.id]: change.member } };
    case 'member.remove': {
      const { [change.memberId]: _gone, ...rest } = state.members;
      return { ...state, members: rest };
    }
  }
}

const DEFAULT_PROFILE: AgentProfile = {
  name: 'Agent',
  role: 'Agent',
  kind: 'external',
  provider: 'unknown',
  departmentId: 'engineering',
  homeRoomId: 'engineering',
  deskSlotId: 'eng-2',
};

function newAgent(id: string, profile: Partial<AgentProfile>, ts: number): AgentState {
  return {
    ...DEFAULT_PROFILE,
    name: id,
    ...profile,
    id,
    status: 'offline',
    activity: 'idle',
    lastEventAt: ts,
    subagents: 0,
    stats: { tools: 0, errors: 0, linesAdded: 0, linesRemoved: 0, costUsd: 0 },
  };
}

function pickProfile(data: Record<string, unknown> | undefined): Partial<AgentProfile> {
  if (!data) return {};
  const out: Partial<AgentProfile> = {};
  for (const key of [
    'name',
    'role',
    'kind',
    'provider',
    'departmentId',
    'homeRoomId',
    'deskSlotId',
    'positionId',
    'style',
    'model',
    'effort',
    'toolTier',
    'instructions',
    'project',
    'appearance',
    'voice',
    'held',
    'computer',
    'engine',
  ] as const) {
    const v = data[key];
    if (typeof v === 'string') (out as Record<string, string>)[key] = v;
  }
  if (Array.isArray(data.allow)) out.allow = data.allow.filter((x): x is string => typeof x === 'string');
  return out;
}

/** Applies one event to one agent. Returns the same object when nothing changed. */
function reduceAgent(a: AgentState, ev: AgentEvent): AgentState {
  const next: AgentState = { ...a, lastEventAt: ev.ts };
  if (ev.sessionId) next.sessionId = ev.sessionId;
  if (ev.text) next.lastText = ev.text;

  // Any sign of life other than a fresh permission prompt means an open prompt was answered.
  if (ev.kind !== 'permission.requested' && next.pendingPermission) {
    if (ev.kind === 'tool.finished' || ev.kind === 'tool.started' || ev.kind === 'turn.ended') {
      next.pendingPermission = undefined;
    }
  }

  switch (ev.kind) {
    case 'agent.registered':
    case 'agent.updated':
      return { ...next, ...pickProfile(ev.data) };
    case 'session.started':
      // An open session waits for input; a hook-reported session of a managed agent is a Remote Control session.
      return {
        ...next,
        status: 'idle',
        activity: 'idle',
        tool: undefined,
        subagents: 0,
        ...(ev.source === 'hook' && next.kind === 'managed' ? { remote: true } : {}),
      };
    case 'session.ended':
      return {
        ...next,
        status: 'offline',
        activity: 'idle',
        tool: undefined,
        pendingPermission: undefined,
        subagents: 0,
        remote: false,
      };
    case 'turn.started':
      return { ...next, status: 'thinking', activity: 'think', tool: undefined };
    case 'turn.ended':
      return { ...next, status: 'idle', activity: 'idle', tool: undefined, pendingPermission: undefined };
    case 'tool.started': {
      const activity = ev.activity ?? 'think';
      return { ...next, status: activity === 'wait' ? 'waiting' : 'working', activity, tool: ev.tool };
    }
    case 'tool.finished': {
      const m = ev.metrics;
      return {
        ...next,
        status: 'thinking',
        activity: ev.activity ?? next.activity,
        tool: ev.tool ?? next.tool,
        stats: {
          ...next.stats,
          tools: next.stats.tools + 1,
          errors: next.stats.errors + (ev.outcome === 'error' ? 1 : 0),
          linesAdded: next.stats.linesAdded + (m?.linesAdded ?? 0),
          linesRemoved: next.stats.linesRemoved + (m?.linesRemoved ?? 0),
        },
      };
    }
    case 'permission.requested':
      return {
        ...next,
        status: 'waiting',
        activity: 'wait',
        tool: ev.tool ?? next.tool,
        pendingPermission: { tool: ev.tool, since: ev.ts },
      };
    case 'subagent.started':
      return { ...next, subagents: next.subagents + 1 };
    case 'subagent.stopped':
      return { ...next, subagents: Math.max(0, next.subagents - 1) };
    case 'context.compacted':
      return { ...next, activity: 'memory' };
    case 'usage':
      return {
        ...next,
        stats: { ...next.stats, costUsd: next.stats.costUsd + (ev.metrics?.costUsd ?? 0) },
      };
    default:
      return next;
  }
}

/**
 * The one reducer. The daemon folds the log through it to build live state; the browser
 * folds the same events through it, so live view and replay can never disagree.
 */
export function reduce(state: WorldState, ev: AgentEvent): WorldState {
  const base: WorldState = { ...state, seq: Math.max(state.seq, ev.seq), lastEventAt: ev.ts };

  if (ev.kind === 'killswitch') {
    return {
      ...base,
      ...(typeof ev.data?.engaged === 'boolean' ? { killswitch: ev.data.engaged } : {}),
      ...(typeof ev.data?.paused === 'boolean' ? { paused: ev.data.paused } : {}),
    };
  }
  if (ev.kind === 'world.changed') {
    return applyChange(base, ev);
  }
  if (ev.kind === 'task.state') {
    const task = Task.safeParse(ev.data?.task);
    if (task.success) base.tasks = { ...state.tasks, [task.data.id]: task.data };
  }
  if (ev.kind === 'approval.created' || ev.kind === 'approval.resolved') {
    const approval = Approval.safeParse(ev.data?.approval);
    if (approval.success) base.approvals = { ...state.approvals, [approval.data.id]: approval.data };
  }
  if (ev.kind === 'quota' && ev.data?.provider === 'codex' && typeof ev.data.status === 'string') {
    // The ChatGPT plan has its own place: Claude's figures (below) decide when background work waits.
    const d = ev.data;
    if (d.windows && typeof d.windows === 'object') {
      base.codexQuota = {
        status: d.status as string,
        windows: d.windows as NonNullable<WorldState['codexQuota']>['windows'],
        ...(typeof d.plan === 'string' ? { plan: d.plan } : {}),
        at: ev.ts,
      };
    }
  } else if (ev.kind === 'quota' && typeof ev.data?.status === 'string') {
    const d = ev.data;
    base.quota = {
      status: d.status as string,
      ...(typeof d.window === 'string' ? { window: d.window } : {}),
      ...(typeof d.resetsAt === 'number' ? { resetsAt: d.resetsAt } : {}),
      ...(d.windows && typeof d.windows === 'object'
        ? { windows: d.windows as NonNullable<WorldState['quota']>['windows'] }
        : state.quota?.windows
          ? { windows: state.quota.windows }
          : {}),
      ...(d.overage && typeof d.overage === 'object'
        ? { overage: d.overage as NonNullable<WorldState['quota']>['overage'] }
        : state.quota?.overage
          ? { overage: state.quota.overage }
          : {}),
      at: ev.ts,
    };
  }
  if (ev.kind === 'usage') {
    const date = dayOf(ev.ts);
    const t = state.today?.date === date ? state.today : { date, costUsd: 0, inTok: 0, outTok: 0, turns: 0 };
    base.today = {
      date,
      costUsd: t.costUsd + (ev.metrics?.costUsd ?? 0),
      inTok: t.inTok + (ev.metrics?.inTok ?? 0),
      outTok: t.outTok + (ev.metrics?.outTok ?? 0),
      turns: t.turns + 1,
    };
  }

  // World notices (updates, safety switches) belong to nobody: no person appears for them.
  if (ev.agentId === SYSTEM_AGENT_ID) {
    return { ...base, agents: state.agents };
  }

  const existing = state.agents[ev.agentId];
  const agent = existing ?? newAgent(ev.agentId, pickProfile(ev.data), ev.ts);
  const updated = reduceAgent(agent, ev);

  const isToolDone = ev.kind === 'tool.finished';
  return {
    ...base,
    agents: { ...state.agents, [ev.agentId]: updated },
    totals: {
      tools: state.totals.tools + (isToolDone ? 1 : 0),
      costUsd: state.totals.costUsd + (ev.kind === 'usage' ? (ev.metrics?.costUsd ?? 0) : 0),
    },
  };
}

/** Everything waiting on the owner: open permission prompts and pending approval requests. */
export function pendingApprovals(state: WorldState): number {
  let n = 0;
  // Managed agents' prompts are approvals already; outside sessions (the Builder) only prompt.
  for (const a of Object.values(state.agents)) if (a.pendingPermission && a.kind !== 'managed') n++;
  for (const a of Object.values(state.approvals)) if (a.status === 'pending') n++;
  return n;
}

/** Open tasks (queued or running), newest first. */
export function openTasks(state: WorldState, assigneeId?: string): Task[] {
  return Object.values(state.tasks)
    .filter(
      (t) =>
        (t.status === 'queued' || t.status === 'running') && (!assigneeId || t.assigneeId === assigneeId),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}
