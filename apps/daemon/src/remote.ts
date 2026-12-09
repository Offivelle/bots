import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { AgentState } from '@offivelle/protocol';
import { paths, type Tokens, watchedSessionSettings } from '@offivelle/runtime';
import { type ClaudeHookPayload, clean } from '@offivelle/world-core';
import { HttpError } from './company.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';
import { type AgentRunner, runArgs } from './runner.ts';

interface TranscriptLine {
  type?: string;
  message?: { role?: string; content?: unknown };
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as Array<{ type?: string; text?: string }>)
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function isOwnerPrompt(line: TranscriptLine): boolean {
  if (line.type !== 'user') return false;
  const c = line.message?.content;
  if (typeof c === 'string') return true;
  return Array.isArray(c) && (c as Array<{ type?: string }>).some((b) => b.type === 'text');
}

/** The agent's reply to the latest owner prompt in a Claude Code transcript (JSONL). */
export function lastAssistantText(jsonl: string): string | null {
  const lines: TranscriptLine[] = [];
  for (const raw of jsonl.split('\n')) {
    if (!raw.trim()) continue;
    try {
      lines.push(JSON.parse(raw) as TranscriptLine);
    } catch {
      // partial last line while the file is being written
    }
  }
  let start = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (isOwnerPrompt(lines[i] as TranscriptLine)) {
      start = i + 1;
      break;
    }
  }
  const parts = lines
    .slice(start)
    .filter((l) => l.type === 'assistant')
    .map((l) => textOf(l.message?.content).trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join('\n\n') : null;
}

/** Only read transcripts Claude Code itself writes (under its config dir's projects/). */
function safeTranscript(path: unknown): string | null {
  if (typeof path !== 'string' || !path.endsWith('.jsonl')) return null;
  const root = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
  const abs = resolve(path);
  // (The system's own slash: on Windows the record lies under C:\\Users\\…\\.claude\\projects\\.)
  return abs.startsWith(`${root}${sep}`) ? abs : null;
}

/**
 * A managed agent running as a Remote Control session reports through hooks like the Builder.
 * Mirror its conversation into the Offivelle Bots chat and keep its Claude session id in step.
 */
export function mirrorRemote(
  log: EventLog,
  hub: Hub,
  runner: AgentRunner,
  agent: AgentState,
  payload: ClaudeHookPayload,
  secrets: readonly string[],
): void {
  if (agent.kind !== 'managed') return;
  const emit = (from: 'owner' | 'agent', content: string) =>
    hub.publish(
      log.append({
        source: 'hook',
        kind: 'message',
        agentId: agent.id,
        sessionId: typeof payload.session_id === 'string' ? payload.session_id : undefined,
        text: clean(content, 300, secrets),
        data: { chat: { from, content } },
      }),
    );
  switch (payload.hook_event_name) {
    case 'SessionStart':
      if (typeof payload.session_id === 'string') runner.adoptSession(agent.id, payload.session_id);
      break;
    case 'UserPromptSubmit':
      if (typeof payload.prompt === 'string' && payload.prompt.trim()) emit('owner', payload.prompt.trim());
      break;
    case 'Stop': {
      const file = safeTranscript(payload.transcript_path);
      if (!file) break;
      try {
        const reply = lastAssistantText(readFileSync(file, 'utf8'));
        if (reply) emit('agent', reply);
      } catch {
        // transcript not readable — the world still shows the turn ending
      }
      break;
    }
  }
}

/**
 * Everything `offivelle remote <agent>` needs to start the agent as a Remote Control session:
 * same persona, same abilities, same conversation, and hooks that report to the world.
 */
export function remoteLaunch(log: EventLog, runner: AgentRunner, tokens: Tokens, agentId: string) {
  const agent = log.state.agents[agentId];
  if (!agent) throw new HttpError(404, `unknown agent "${agentId}"`);
  if (agent.kind !== 'managed' || agent.provider !== 'claude') {
    throw new HttpError(400, `${agent.name} can't run as a Remote Control session`);
  }
  if (runner.isBusy(agentId))
    throw new HttpError(409, `${agent.name} is answering a message — try again in a moment`);
  const { cwd, home, personaFile } = runner.prepare(agentId);
  mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
  const settingsFile = join(paths().runtime, `remote-${agentId}.settings.json`);
  writeFileSync(
    settingsFile,
    `${JSON.stringify(watchedSessionSettings(tokens.ingest, agentId), null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  const company = log.state.company.name;
  const name = `${agent.name} · ${company}`;
  const sessionId = runner.session(agentId);
  return {
    name,
    cwd,
    args: [
      '--remote-control',
      name,
      '--settings',
      settingsFile,
      ...runArgs(agent, personaFile, cwd !== home ? { addDirs: [home] } : {}),
      ...(sessionId ? ['--resume', sessionId] : []),
    ],
  };
}
