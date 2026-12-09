import type { NewAgentEvent, PlanItem, ToolRef } from '@offivelle/protocol';
import { classifyTool, isDispatch } from './classify.ts';
import { claudeStepInput, claudeStepResult, type DetailPart, keep, planFromTodos } from './detail.ts';
import { summarizeTool } from './normalize-claude-hook.ts';
import { clean } from './redact.ts';

/**
 * One line of `claude -p --output-format stream-json --verbose`. Only the fields we use;
 * everything else is tolerated and ignored (the format grows over time).
 */
export interface ClaudeStreamLine {
  type?: string;
  subtype?: string;
  session_id?: string;
  apiKeySource?: string;
  model?: string;
  message?: { content?: unknown };
  parent_tool_use_id?: string | null;
  result?: unknown;
  is_error?: boolean;
  total_cost_usd?: number;
  duration_ms?: number;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
  rate_limit_info?: {
    status?: string;
    resetsAt?: number;
    rateLimitType?: string;
    /** Per-window use of the plan, e.g. five_hour / seven_day: utilization 0–1 and reset time (s). */
    unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }>;
    /** Paid extra usage beyond the plan: "allowed", "rejected" (off)… */
    overageStatus?: string;
    /** This run is billed as extra usage, past what the plan includes. */
    isUsingOverage?: boolean;
  };
  [key: string]: unknown;
}

interface Block {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  /** A tool result's answer: a string, or a list of text and picture parts. */
  content?: unknown;
}

const blocks = (content: unknown): Block[] => (Array.isArray(content) ? (content as Block[]) : []);

export interface StreamContext {
  agentId: string;
  runId?: string;
  cwd?: string;
  secrets?: readonly string[];
  /** tool_use_id → tool, so results can be matched to their call. */
  tools: Map<string, ToolRef & { activity: ReturnType<typeof classifyTool> }>;
  /** Tool calls that are told another way (the plan): their results make no step. */
  quiet?: Set<string>;
  /**
   * The plan as Claude's task tools build it, one call at a time (TaskCreate, TaskUpdate): the
   * lines by task id in the order they were made, and the ones still waiting for their id.
   */
  tasks?: { items: Map<string, PlanItem>; waiting: Map<string, string> };
  /** Receives what each step was given and what came back (kept beside the log, not in it). */
  detail?: (part: DetailPart) => void;
}

/** Claude Code's task tools: the agent's plan, one call per change. */
const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);
const TASK_STATES: Record<string, PlanItem['state']> = {
  pending: 'todo',
  in_progress: 'doing',
  completed: 'done',
};
/** The plan as it stands, in the order its lines were made (a copy: later changes don't reach it). */
const taskPlan = (ctx: StreamContext): PlanItem[] =>
  [...(ctx.tasks?.items.values() ?? [])].slice(0, 30).map((p) => ({ ...p }));

/**
 * Convert one stream-json line from an agent run into AgentEvents.
 * Assistant text becomes a chat message from the agent; tool calls drive the world.
 */
export function normalizeClaudeStream(line: ClaudeStreamLine, ctx: StreamContext): NewAgentEvent[] {
  const base = {
    source: 'claude_stream' as const,
    agentId: ctx.agentId,
    runId: ctx.runId,
    sessionId: line.session_id,
  };
  const secrets = ctx.secrets ?? [];
  const out: NewAgentEvent[] = [];
  const subagent = typeof line.parent_tool_use_id === 'string' ? line.parent_tool_use_id : undefined;

  switch (line.type) {
    case 'assistant': {
      for (const b of blocks(line.message?.content)) {
        if (b.type === 'text' && b.text?.trim() && !subagent) {
          const content = b.text.trim();
          out.push({
            ...base,
            kind: 'message',
            text: clean(content, 300, secrets),
            data: { chat: { from: 'agent', content } },
          });
        } else if (b.type === 'tool_use' && b.name && TASK_TOOLS.has(b.name)) {
          // The same plan, built one call at a time (newer Claude Code has these instead of TodoWrite).
          if (b.id) {
            ctx.quiet ??= new Set();
            ctx.quiet.add(b.id);
          }
          if (subagent) continue;
          ctx.tasks ??= { items: new Map(), waiting: new Map() };
          const text =
            typeof b.input?.subject === 'string' ? b.input.subject.replace(/\s+/g, ' ').trim() : '';
          if (b.name === 'TaskCreate' && b.id && text) {
            // Its number arrives with the result; the line is added then.
            ctx.tasks.waiting.set(b.id, keep(text, 160, secrets));
          } else if (b.name === 'TaskUpdate') {
            const id = String(b.input?.taskId ?? '');
            const item = ctx.tasks.items.get(id);
            // A task from an earlier job is not part of this job's plan.
            if (!item) continue;
            const status = String(b.input?.status ?? '');
            if (status === 'deleted') ctx.tasks.items.delete(id);
            else {
              if (status in TASK_STATES) item.state = TASK_STATES[status] as PlanItem['state'];
              if (text) item.text = keep(text, 160, secrets);
            }
            out.push({ ...base, kind: 'plan', activity: 'think', data: { plan: taskPlan(ctx) } });
          }
        } else if (b.type === 'tool_use' && b.name === 'TodoWrite') {
          // The agent's own plan: told as a plan the owner can watch tick, not as a tool call.
          const plan = planFromTodos(b.input?.todos, secrets);
          if (b.id) {
            ctx.quiet ??= new Set();
            ctx.quiet.add(b.id);
          }
          if (plan && !subagent) out.push({ ...base, kind: 'plan', activity: 'think', data: { plan } });
        } else if (b.type === 'tool_use' && b.name) {
          const activity = classifyTool(b.name, b.input);
          const target = isDispatch(b.name, b.input) ? 'push' : undefined;
          const tool: ToolRef = {
            name: b.name,
            useId: b.id,
            summary: summarizeTool(b.name, b.input, ctx.cwd, secrets),
            ...(target ? { target } : {}),
          };
          if (b.id) {
            ctx.tools.set(b.id, { ...tool, activity });
            const input = claudeStepInput(b.name, b.input, ctx.cwd, secrets);
            if (input && ctx.detail) ctx.detail({ useId: b.id, tool: b.name, input });
          }
          out.push({
            ...base,
            kind: 'tool.started',
            activity,
            tool,
            ...(subagent ? { parentToolUseId: subagent } : {}),
          });
        }
      }
      break;
    }
    case 'user': {
      for (const b of blocks(line.message?.content)) {
        if (b.type !== 'tool_result' || !b.tool_use_id) continue;
        const made = ctx.tasks?.waiting.get(b.tool_use_id);
        if (made !== undefined && ctx.tasks) {
          ctx.tasks.waiting.delete(b.tool_use_id);
          if (!b.is_error) {
            // "Task #3 created successfully: …": its number is how later updates name it.
            const said = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
            const id = /#(\d+)/.exec(said)?.[1] ?? String(ctx.tasks.items.size + 1);
            ctx.tasks.items.set(id, { text: made, state: 'todo' });
            out.push({ ...base, kind: 'plan', activity: 'think', data: { plan: taskPlan(ctx) } });
          }
        }
        if (ctx.quiet?.delete(b.tool_use_id)) continue;
        const known = ctx.tools.get(b.tool_use_id);
        ctx.tools.delete(b.tool_use_id);
        const result = claudeStepResult(known?.name, b.content, b.is_error === true, secrets);
        if (result && ctx.detail) ctx.detail({ useId: b.tool_use_id, result });
        out.push({
          ...base,
          kind: 'tool.finished',
          activity: known?.activity ?? 'think',
          tool: known ? { name: known.name, useId: known.useId, summary: known.summary } : { name: 'tool' },
          outcome: b.is_error ? 'error' : 'ok',
        });
      }
      break;
    }
    case 'result': {
      const u = line.usage;
      out.push({
        ...base,
        kind: 'usage',
        metrics: {
          ...(typeof line.total_cost_usd === 'number' ? { costUsd: line.total_cost_usd } : {}),
          ...(typeof line.duration_ms === 'number' ? { durationMs: line.duration_ms } : {}),
          ...(u?.input_tokens !== undefined ? { inTok: u.input_tokens } : {}),
          ...(u?.output_tokens !== undefined ? { outTok: u.output_tokens } : {}),
          ...(u?.cache_read_input_tokens !== undefined ? { cacheTok: u.cache_read_input_tokens } : {}),
        },
      });
      const failed = line.is_error === true || (line.subtype !== undefined && line.subtype !== 'success');
      out.push({
        ...base,
        kind: 'turn.ended',
        activity: 'idle',
        outcome: failed ? 'error' : 'ok',
        ...(failed ? { text: clean(`run ended: ${line.subtype ?? 'error'}`, 200, secrets) } : {}),
      });
      break;
    }
    case 'rate_limit_event': {
      const info = line.rate_limit_info;
      if (info) {
        out.push({
          ...base,
          kind: 'quota',
          data: {
            status: info.status,
            resetsAt: info.resetsAt,
            window: info.rateLimitType,
            provider: 'claude',
            ...(info.unifiedWindows ? { windows: info.unifiedWindows } : {}),
            ...(info.overageStatus !== undefined || info.isUsingOverage !== undefined
              ? {
                  overage: {
                    ...(typeof info.overageStatus === 'string' ? { status: info.overageStatus } : {}),
                    using: info.isUsingOverage === true,
                  },
                }
              : {}),
          },
        });
      }
      break;
    }
  }
  return out;
}
