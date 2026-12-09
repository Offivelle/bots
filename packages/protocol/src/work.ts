import { z } from 'zod';
import { EFFORTS, TOOL_TIERS } from './company.ts';
import { ActionRequest } from './connectors.ts';
import { SettingsChoice } from './library.ts';

/** Who started something: the human owner, or an agent (by id). */
export const OWNER = 'owner';

export const TASK_STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** A piece of work given to one agent — by the owner or by a manager agent. */
export const Task = z.object({
  id: z.string(),
  title: z.string(),
  detail: z.string().optional(),
  assigneeId: z.string(),
  /** "owner" or the id of the agent that assigned it. */
  createdBy: z.string(),
  status: z.enum(TASK_STATUSES),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** Latest progress note from the assignee. */
  progress: z.string().optional(),
  /** The assignee's summary when done (or why it failed). */
  result: z.string().optional(),
  /** Files the assignee made, relative to its folder. */
  files: z.array(z.string()).optional(),
  /**
   * A quick one-turn job from the owner (the first-run starter jobs): done by the assignee itself
   * right away — no company tools (no hiring or delegating), low effort. Only the owner's setup
   * screen sets it; agents can't.
   */
  quick: z.boolean().optional(),
});
export type Task = z.infer<typeof Task>;

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...Array<keyof T & string>];

/** What a hire request asks for (from the CEO's `hire` tool); the owner approves it first. */
export const HireRequest = z
  .object({
    name: z.string().trim().min(1).max(32),
    departmentId: z.string().min(1).max(40),
    positionId: z.string().max(60).optional(),
    role: z.string().trim().min(1).max(80).optional(),
    provider: z.enum(['claude', 'codex', 'ollama']).default('claude'),
    model: z
      .string()
      .regex(/^[\w.:/-]{1,80}$/)
      .optional(),
    effort: z.enum(EFFORTS).optional(),
    toolTier: z.enum(keys(TOOL_TIERS)).optional(),
    /** Extra standing instructions written for this hire (shown to the owner before approval). */
    instructions: z.string().trim().max(6000).optional(),
    /** A git repository they work in (own worktree and branch). */
    project: z.string().max(400).optional(),
  })
  .refine((v) => v.positionId || v.role, { message: 'give a position_id (or a custom role)' });
export type HireRequest = z.infer<typeof HireRequest>;

export const APPROVAL_STATUSES = ['pending', 'approved', 'denied'] as const;

/** A risky action an agent wants to take (from the policy check before it runs). */
export const ToolRequest = z.object({
  name: z.string(),
  /** What exactly would run, e.g. the shell command. */
  summary: z.string(),
  risk: z.enum(['external', 'forbidden']),
  /** Why it needs the owner, in plain words. */
  why: z.string(),
  /** Key for "always allow" (e.g. "git push"); absent when it can't be allowed in general. */
  signature: z.string().optional(),
});
export type ToolRequest = z.infer<typeof ToolRequest>;

/** Something an agent asks to keep in the company's memory (the Offivelle Bots vault). */
export const MemoryRequest = z.object({
  title: z.string().max(120),
  note: z.string().max(8000),
});
export type MemoryRequest = z.infer<typeof MemoryRequest>;

/**
 * Something an agent wants that only the owner can allow: a hire, a risky command, a memory, or a
 * connector action. "test" is the harmless request from Settings → Phone (answering it does nothing).
 */
export const Approval = z.object({
  id: z.string(),
  kind: z.enum(['hire', 'tool', 'memory', 'action', 'automation', 'install', 'test']),
  requestedBy: z.string(),
  title: z.string(),
  /** The agent's reason, in its own words. */
  reason: z.string().optional(),
  hire: HireRequest.optional(),
  tool: ToolRequest.optional(),
  memory: MemoryRequest.optional(),
  action: ActionRequest.optional(),
  /** A proposed automation (its full details are in WorldState.automations). */
  automationId: z.string().optional(),
  /** A Library item an agent asked to install (the checked plan waits in the daemon). */
  install: z.object({ planId: z.string(), id: z.string(), name: z.string(), version: z.string() }).optional(),
  runId: z.string().optional(),
  status: z.enum(APPROVAL_STATUSES),
  createdAt: z.number(),
  decidedAt: z.number().optional(),
  note: z.string().optional(),
  /** What happened after approval (e.g. the new agent's id). */
  outcome: z.string().optional(),
  /** Who decided (the owner, or a member's name). */
  decidedBy: z.string().optional(),
  /**
   * A short code of exactly what will happen (the kind and the exact command, payload or amount).
   * The Mac and the phone show it; an answer given for another code is refused.
   */
  fingerprint: z.string().max(40).optional(),
  /** Why this one is high risk (pays, deletes, pushes code, sends to people outside, installs). */
  highRisk: z.string().max(200).optional(),
  /** Approved on the phone; a high-risk request then waits for a confirm on the Mac. */
  phone: z.object({ at: z.number(), via: z.enum(['telegram', 'push', 'web']) }).optional(),
});
export type Approval = z.infer<typeof Approval>;

/** The check code people compare: the first 8 characters of the fingerprint, as "7f3a-91c2". */
export function checkCode(fingerprint: string | undefined): string {
  return fingerprint ? `${fingerprint.slice(0, 4)}-${fingerprint.slice(4, 8)}` : '';
}

/** POST /v1/tasks — the owner gives an agent a task directly. */
export const CreateTask = z.object({
  assigneeId: z.string().min(1),
  title: z.string().trim().min(2).max(140),
  detail: z.string().trim().max(8000).optional(),
});
export type CreateTask = z.infer<typeof CreateTask>;

/** POST /v1/approvals/:id */
export const DecideApproval = z.object({
  /** "always" = approve, and allow this kind of action for this agent from now on. */
  decision: z.enum(['approve', 'deny', 'always']),
  note: z.string().trim().max(500).optional(),
  /** Connector actions: the owner's edits to what is sent (text fields only). */
  args: z.record(z.string(), z.string().max(100_000)).optional(),
  /** Installs: the owner's settings from the "before you install" sheet; keys go to the key store. */
  install: z
    .object({
      settings: SettingsChoice.optional(),
      secrets: z.record(z.string(), z.string().max(4000)).optional(),
    })
    .optional(),
  /** The fingerprint of the request as the person saw it; refused if the request changed since. */
  fingerprint: z.string().max(40).optional(),
  /** A button on a phone notification: the one-time card it carried. */
  card: z.string().max(40).optional(),
});
export type DecideApproval = z.infer<typeof DecideApproval>;
