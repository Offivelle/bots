import type { NewAgentEvent, ToolRef } from '@offivelle/protocol';
import { classifyTool, isDispatch } from './classify.ts';
import { type DetailPart, keep, planFromChecklist } from './detail.ts';
import { relativeTo } from './paths.ts';
import { clean } from './redact.ts';

/** One line of `codex exec --json`. Only the fields we use; the rest is tolerated. */
export interface CodexLine {
  type?: string;
  thread_id?: string;
  item?: {
    id?: string;
    type?: string;
    text?: string;
    command?: string;
    /** What a command printed. */
    aggregated_output?: string;
    exit_code?: number | null;
    /** A `todo_list` item's lines. */
    items?: Array<{ text?: string; completed?: boolean }>;
    status?: string;
    changes?: Array<{ path?: string; kind?: string }>;
    query?: string;
    server?: string;
    tool?: string;
  };
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number };
  error?: { message?: string } | string;
  message?: string;
  [key: string]: unknown;
}

export interface CodexContext {
  agentId: string;
  runId?: string;
  cwd?: string;
  secrets?: readonly string[];
  /** item id → tool, so completions match their start. */
  started: Map<string, ToolRef & { activity: ReturnType<typeof classifyTool> }>;
  /** Receives what each step was given and what came back (kept beside the log, not in it). */
  detail?: (part: DetailPart) => void;
}

/** `/bin/zsh -lc 'pnpm test'` → `pnpm test` */
export function unwrapShell(command: string): string {
  const m = /^(?:\/bin\/)?(?:ba|z)?sh\s+-l?c\s+(.+)$/s.exec(command.trim());
  if (!m?.[1]) return command.trim();
  const inner = m[1].trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(inner);
  return quoted?.[2] ?? inner;
}

const rel = relativeTo;

function toolFor(
  item: NonNullable<CodexLine['item']>,
  ctx: CodexContext,
): (ToolRef & { activity: ReturnType<typeof classifyTool> }) | null {
  const secrets = ctx.secrets ?? [];
  switch (item.type) {
    case 'command_execution': {
      const command = unwrapShell(item.command ?? '');
      const input = { command };
      return {
        name: 'Bash',
        useId: item.id,
        summary: clean(command, 140, secrets),
        activity: classifyTool('Bash', input),
        ...(isDispatch('Bash', input) ? { target: 'push' } : {}),
      };
    }
    case 'file_change': {
      const first = item.changes?.[0]?.path;
      return {
        name: 'Edit',
        useId: item.id,
        ...(first ? { summary: clean(rel(first, ctx.cwd), 140, secrets) } : {}),
        activity: 'edit',
      };
    }
    case 'web_search':
      return {
        name: 'WebSearch',
        useId: item.id,
        ...(item.query ? { summary: clean(item.query, 140, secrets) } : {}),
        activity: 'web',
      };
    case 'mcp_tool_call': {
      const name = `mcp__${item.server ?? 'mcp'}__${item.tool ?? 'tool'}`;
      return {
        name,
        useId: item.id,
        summary: `${item.server ?? ''} · ${item.tool ?? ''}`,
        activity: classifyTool(name, undefined),
      };
    }
    default:
      return null;
  }
}

/** What a finished Codex step was given and what came back, for the owner to look at. */
function detailOf(
  item: NonNullable<CodexLine['item']>,
  tool: string,
  failed: boolean,
  ctx: CodexContext,
): Pick<DetailPart, 'input' | 'result'> | null {
  const secrets = ctx.secrets ?? [];
  if (item.type === 'command_execution') {
    const output = (item.aggregated_output ?? '').trim();
    return {
      input: { command: keep(unwrapShell(item.command ?? ''), 2000, secrets) },
      result: {
        ...(output ? { text: keep(output, 6000, secrets, 'tail') } : {}),
        ...(typeof item.exit_code === 'number' ? { exitCode: item.exit_code } : {}),
        ...(failed ? { failed: true } : {}),
      },
    };
  }
  if (item.type === 'file_change') {
    const files = (item.changes ?? [])
      .filter((c) => c.path)
      .slice(0, 40)
      .map((c) => ({ path: keep(rel(c.path as string, ctx.cwd), 300, secrets), kind: c.kind ?? 'update' }));
    return files.length > 0 ? { input: { files }, ...(failed ? { result: { failed: true } } : {}) } : null;
  }
  if (item.type === 'web_search' && item.query) return { input: { query: keep(item.query, 300, secrets) } };
  return failed && tool ? { result: { failed: true } } : null;
}

/**
 * Convert one `codex exec --json` line into AgentEvents — the same events Claude runs produce,
 * so the world, the chat and replay don't care which brain an agent uses.
 */
export function normalizeCodex(line: CodexLine, ctx: CodexContext): NewAgentEvent[] {
  const base = { source: 'codex' as const, agentId: ctx.agentId, runId: ctx.runId };
  const secrets = ctx.secrets ?? [];
  const out: NewAgentEvent[] = [];
  const item = line.item;

  // The agent's own plan: told as a plan the owner can watch tick, not as a tool call.
  if (item?.type === 'todo_list' && line.type?.startsWith('item.')) {
    const plan = planFromChecklist(item.items, line.type !== 'item.completed', secrets);
    return plan ? [{ ...base, kind: 'plan', activity: 'think', data: { plan } }] : [];
  }

  switch (line.type) {
    case 'item.started': {
      if (!item?.id) break;
      const tool = toolFor(item, ctx);
      if (!tool) break;
      ctx.started.set(item.id, tool);
      const { activity, ...ref } = tool;
      out.push({ ...base, kind: 'tool.started', activity, tool: ref });
      break;
    }
    case 'item.completed': {
      if (!item) break;
      if (item.type === 'agent_message' && item.text?.trim()) {
        const content = item.text.trim();
        out.push({
          ...base,
          kind: 'message',
          text: clean(content, 300, secrets),
          data: { chat: { from: 'agent', content } },
        });
        break;
      }
      // Completion carries the final details (a web search's query only appears here).
      const prior = item.id ? ctx.started.get(item.id) : undefined;
      const fresh = toolFor(item, ctx);
      const tool = prior && fresh ? { ...prior, ...fresh, activity: prior.activity } : (fresh ?? prior);
      if (!tool) break;
      const { activity, ...ref } = tool;
      if (!item.id || !ctx.started.has(item.id))
        out.push({ ...base, kind: 'tool.started', activity, tool: ref });
      if (item.id) ctx.started.delete(item.id);
      const failed =
        item.status === 'failed' ||
        item.status === 'declined' ||
        (item.type === 'command_execution' && typeof item.exit_code === 'number' && item.exit_code !== 0);
      out.push({ ...base, kind: 'tool.finished', activity, tool: ref, outcome: failed ? 'error' : 'ok' });
      if (item.id && ctx.detail) {
        const part = detailOf(item, ref.name, failed, ctx);
        if (part) ctx.detail({ useId: item.id, tool: ref.name, ...part });
      }
      break;
    }
    case 'turn.completed': {
      const u = line.usage;
      out.push({
        ...base,
        kind: 'usage',
        metrics: {
          ...(u?.input_tokens !== undefined ? { inTok: u.input_tokens } : {}),
          ...(u?.output_tokens !== undefined ? { outTok: u.output_tokens } : {}),
          ...(u?.cached_input_tokens !== undefined ? { cacheTok: u.cached_input_tokens } : {}),
        },
      });
      out.push({ ...base, kind: 'turn.ended', activity: 'idle', outcome: 'ok' });
      break;
    }
    case 'turn.failed':
    case 'error': {
      const msg = plainError(
        (typeof line.error === 'string' ? line.error : line.error?.message) ??
          line.message ??
          'Codex reported an error',
      );
      out.push({ ...base, kind: 'alert', text: clean(msg, 300, secrets) });
      if (line.type === 'turn.failed')
        out.push({ ...base, kind: 'turn.ended', activity: 'idle', outcome: 'error' });
      break;
    }
  }
  return out;
}

/**
 * Codex sometimes passes the service's answer through as raw JSON
 * (`{"type":"error","status":400,"error":{"message":"…"}}`): keep the sentence a person can read.
 */
function plainError(text: string): string {
  if (!text.trimStart().startsWith('{')) return text;
  try {
    const raw = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const inner = typeof raw.error === 'string' ? raw.error : (raw.error?.message ?? raw.message);
    return typeof inner === 'string' && inner.trim() ? inner : text;
  } catch {
    return text;
  }
}
