import { z } from 'zod';

/**
 * AgentEvent v1 — the single normalized record every source (Claude hooks, agent
 * stream-json, Codex, the daemon, the user) is converted into. The append-only log,
 * the reducer, the WebSocket feed and replay all speak only this type.
 */

export const EVENT_KINDS = [
  /** A person changed something (who, which route, the result) — the audit log. */
  'audit',
  'agent.registered',
  'agent.updated',
  'session.started',
  'session.ended',
  'turn.started',
  'turn.ended',
  'message',
  'tool.started',
  'tool.finished',
  'subagent.started',
  'subagent.stopped',
  'permission.requested',
  'approval.created',
  'approval.resolved',
  'context.compacted',
  /** The agent's own plan for the job changed: `data.plan` is the whole list (PlanItem[]). */
  'plan',
  /** A job changed files in the agent's folders: `data.receipt` (Receipt) lists them; it can be undone. */
  'receipt',
  'run.state',
  'task.state',
  'usage',
  'quota',
  'budget',
  'memory.proposed',
  'memory.applied',
  'alert',
  'killswitch',
  'world.changed',
  /** System 1 (the local decision model) answered a question, or the owner rated an answer. */
  'decision',
] as const;
export const EventKind = z.enum(EVENT_KINDS);
export type EventKind = z.infer<typeof EventKind>;

export const ACTIVITIES = [
  'read',
  'search',
  'edit',
  'shell',
  'test',
  'git',
  'web',
  'mcp',
  'delegate',
  'memory',
  'think',
  'wait',
  'idle',
] as const;
export const Activity = z.enum(ACTIVITIES);
export type Activity = z.infer<typeof Activity>;

export const EventSource = z.enum(['hook', 'claude_stream', 'codex', 'daemon', 'user']);
export type EventSource = z.infer<typeof EventSource>;

export const Outcome = z.enum(['ok', 'error', 'denied', 'interrupted']);
export type Outcome = z.infer<typeof Outcome>;

export const RiskTier = z.enum(['read', 'routine', 'external', 'forbidden']);
export type RiskTier = z.infer<typeof RiskTier>;

export const ToolRef = z.object({
  name: z.string(),
  useId: z.string().optional(),
  /** Short human summary, e.g. "pnpm test" or "src/App.tsx". Secrets already redacted. */
  summary: z.string().optional(),
  /** Hint for the world director, e.g. "push" for git push, a hostname for web. */
  target: z.string().optional(),
  risk: RiskTier.optional(),
});
export type ToolRef = z.infer<typeof ToolRef>;

export const Metrics = z
  .object({
    inTok: z.number(),
    outTok: z.number(),
    cacheTok: z.number(),
    costUsd: z.number(),
    durationMs: z.number(),
    linesAdded: z.number(),
    linesRemoved: z.number(),
  })
  .partial();
export type Metrics = z.infer<typeof Metrics>;

export const AgentEvent = z.object({
  v: z.literal(1),
  id: z.string(),
  /** Assigned by the daemon's single writer; 0 before append. */
  seq: z.number().int().nonnegative(),
  ts: z.number(),
  source: EventSource,
  kind: EventKind,
  agentId: z.string(),
  runId: z.string().optional(),
  taskId: z.string().optional(),
  sessionId: z.string().optional(),
  parentToolUseId: z.string().optional(),
  activity: Activity.optional(),
  tool: ToolRef.optional(),
  outcome: Outcome.optional(),
  metrics: Metrics.optional(),
  text: z.string().max(500).optional(),
  untrusted: z.boolean().optional(),
  /** Kind-specific payload (e.g. the profile carried by agent.registered). */
  data: z.record(z.string(), z.unknown()).optional(),
});
export type AgentEvent = z.infer<typeof AgentEvent>;

/** An event before the daemon has stamped it. */
export type NewAgentEvent = Omit<AgentEvent, 'v' | 'id' | 'seq' | 'ts'> & {
  id?: string;
  ts?: number;
};

/** Agent id used for events that belong to the world itself (kill switch, world changes). */
export const SYSTEM_AGENT_ID = 'system';
/** Agent id of the Claude Code session that is building Offivelle Bots. */
export const BUILDER_AGENT_ID = 'builder';
