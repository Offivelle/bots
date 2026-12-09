import type { NewAgentEvent, ToolRef } from '@offivelle/protocol';
import { classifyTool, isDispatch } from './classify.ts';
import { relativeTo } from './paths.ts';
import { clean } from './redact.ts';

/** The fields of a Claude Code hook payload we rely on. Everything else is ignored. */
export interface ClaudeHookPayload {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_use_id?: string;
  tool_response?: unknown;
  prompt?: string;
  message?: string;
  notification_type?: string;
  agent_id?: string;
  agent_type?: string;
  source?: string;
  error?: unknown;
  [key: string]: unknown;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

function lineCount(v: unknown): number {
  if (typeof v !== 'string' || v.length === 0) return 0;
  return v.split('\n').length;
}

const relPath = relativeTo;

/** Environment-agnostic (no DOM/Node URL global needed): this package runs in both. */
function hostname(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^:/?#]+)/i.exec(url);
  return m?.[1] ?? url;
}

/** A short, redacted, human summary of what a tool call is touching. */
export function summarizeTool(
  name: string,
  input: Record<string, unknown> | undefined,
  cwd: string | undefined,
  secrets: readonly string[] = [],
): string | undefined {
  const i = input ?? {};
  const filePath = str(i.file_path) ?? str(i.notebook_path) ?? str(i.path);
  let raw: string | undefined;
  switch (name) {
    case 'Bash':
      raw = str(i.command);
      break;
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      raw = filePath ? relPath(filePath, cwd) : undefined;
      break;
    case 'Grep':
    case 'Glob':
      raw = str(i.pattern);
      break;
    case 'WebFetch':
      raw = str(i.url) ? hostname(str(i.url) as string) : undefined;
      break;
    case 'WebSearch':
      raw = str(i.query);
      break;
    case 'Agent':
    case 'Task':
      raw = str(i.description) ?? str(i.subagent_type);
      break;
    default:
      if (name.startsWith('mcp__')) raw = name.slice(5).replace('__', ' · ');
      else raw = filePath ? relPath(filePath, cwd) : undefined;
  }
  return raw ? clean(raw, 140, secrets) : undefined;
}

function editMetrics(name: string, input: Record<string, unknown> | undefined) {
  const i = input ?? {};
  if (name === 'Write') return { linesAdded: lineCount(i.content), linesRemoved: 0 };
  if (name === 'Edit') return { linesAdded: lineCount(i.new_string), linesRemoved: lineCount(i.old_string) };
  if (name === 'MultiEdit' && Array.isArray(i.edits)) {
    let added = 0;
    let removed = 0;
    for (const e of i.edits as Array<Record<string, unknown>>) {
      added += lineCount(e.new_string);
      removed += lineCount(e.old_string);
    }
    return { linesAdded: added, linesRemoved: removed };
  }
  return undefined;
}

/**
 * Convert one Claude Code hook POST into zero or one AgentEvent.
 * Pure: no clock, no I/O — the daemon stamps id/ts/seq when it appends.
 */
export function normalizeClaudeHook(
  payload: ClaudeHookPayload,
  agentId: string,
  secrets: readonly string[] = [],
): NewAgentEvent | null {
  const event = payload.hook_event_name;
  const base = {
    source: 'hook' as const,
    agentId,
    sessionId: str(payload.session_id),
  };
  const toolName = str(payload.tool_name);
  const tool = (): ToolRef | undefined => {
    if (!toolName) return undefined;
    const target = isDispatch(toolName, payload.tool_input)
      ? 'push'
      : toolName === 'WebFetch' && str(payload.tool_input?.url)
        ? hostname(str(payload.tool_input?.url) as string)
        : undefined;
    return {
      name: toolName,
      useId: str(payload.tool_use_id),
      summary: summarizeTool(toolName, payload.tool_input, payload.cwd, secrets),
      ...(target ? { target } : {}),
    };
  };

  switch (event) {
    case 'SessionStart':
      return { ...base, kind: 'session.started', activity: 'think', text: str(payload.source) };
    case 'SessionEnd':
      return { ...base, kind: 'session.ended', activity: 'idle' };
    case 'UserPromptSubmit':
      return {
        ...base,
        kind: 'turn.started',
        activity: 'think',
        text: str(payload.prompt) ? clean(payload.prompt as string, 200, secrets) : undefined,
      };
    case 'PreToolUse':
      if (!toolName) return null;
      return {
        ...base,
        kind: 'tool.started',
        activity: classifyTool(toolName, payload.tool_input),
        tool: tool(),
      };
    case 'PostToolUse': {
      if (!toolName) return null;
      const m = editMetrics(toolName, payload.tool_input);
      return {
        ...base,
        kind: 'tool.finished',
        activity: classifyTool(toolName, payload.tool_input),
        tool: tool(),
        outcome: 'ok',
        ...(m ? { metrics: m } : {}),
      };
    }
    case 'PostToolUseFailure':
      if (!toolName) return null;
      return {
        ...base,
        kind: 'tool.finished',
        activity: classifyTool(toolName, payload.tool_input),
        tool: tool(),
        outcome: 'error',
        text: payload.error ? clean(String(payload.error), 200, secrets) : undefined,
      };
    case 'PermissionRequest':
      return { ...base, kind: 'permission.requested', activity: 'wait', tool: tool() };
    case 'PermissionDenied':
      return { ...base, kind: 'tool.finished', activity: 'wait', tool: tool(), outcome: 'denied' };
    case 'Notification':
      return {
        ...base,
        kind: 'message',
        text: str(payload.message) ? clean(payload.message as string, 200, secrets) : undefined,
        data: str(payload.notification_type) ? { notificationType: payload.notification_type } : undefined,
      };
    case 'Stop':
      return { ...base, kind: 'turn.ended', activity: 'idle', outcome: 'ok' };
    case 'StopFailure':
      return { ...base, kind: 'turn.ended', activity: 'idle', outcome: 'error' };
    case 'SubagentStart':
      return {
        ...base,
        kind: 'subagent.started',
        activity: 'delegate',
        text: str(payload.agent_type),
        data: str(payload.agent_id) ? { subagentId: payload.agent_id } : undefined,
      };
    case 'SubagentStop':
      return {
        ...base,
        kind: 'subagent.stopped',
        text: str(payload.agent_type),
        data: str(payload.agent_id) ? { subagentId: payload.agent_id } : undefined,
      };
    case 'PreCompact':
    case 'PostCompact':
      return { ...base, kind: 'context.compacted', activity: 'memory', text: event };
    default:
      return null;
  }
}
