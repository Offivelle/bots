import {
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
  execFileSync,
  spawn,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  type AgentState,
  type NewAgentEvent,
  type Receipt,
  type SetupFix,
  SYSTEM_AGENT_ID,
  type Task,
} from '@offivelle/protocol';
import { agentBranch, cleanClaudeEnv, here, paths } from '@offivelle/runtime';
import {
  type ClaudeStreamLine,
  type CodexContext,
  type CodexLine,
  clean,
  type DetailPart,
  dayOf,
  normalizeClaudeStream,
  normalizeCodex,
  redact,
  type StreamContext,
} from '@offivelle/world-core';
import { agentFolders } from './agent-files.ts';
import { brainKey } from './brain-keys.ts';
import type { Checkpoints } from './checkpoints.ts';
import { clusterCodexArgs, clusterInfo, localTrouble, pickClusterModel } from './cluster.ts';
import { codexLimits } from './codex-limits.ts';
import { HttpError } from './company.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';
import { type GrantedSkill, syncSkills } from './library/skill.ts';
import { RunTokens } from './mcp.ts';
import { note } from './notes.ts';
import { buildPersona, readBrief } from './persona.ts';
import { officeText } from './readable.ts';
import type { Steps } from './steps.ts';
import {
  claudeAuth,
  claudeModels,
  codexAuth,
  codexBin,
  codexDefaults,
  codexHome,
  codexModels,
  ollamaInfo,
  onClaudePlan,
  pickCodexModel,
  pickLocalModel,
} from './system.ts';

/**
 * A reply while it is being written: Claude Code's partial-message lines, joined into the text
 * so far and passed on a few times a second. Only the agent's own words to the owner; what a
 * helper inside the run writes, and tool input, are not part of it.
 */
export class Writing {
  private text = '';
  private sent = '';
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly tell: (text: string) => void,
    private readonly everyMs = 120,
  ) {}

  take(line: { parent_tool_use_id?: string | null; event?: unknown }): void {
    if (typeof line.parent_tool_use_id === 'string') return;
    const event = line.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
    if (event?.type === 'message_start') {
      this.text = '';
      return;
    }
    if (event?.type !== 'content_block_delta' || event.delta?.type !== 'text_delta') return;
    this.text += event.delta.text ?? '';
    // Long answers: only the newest part moves, so only that is sent.
    if (this.text.length > 6000) this.text = this.text.slice(-6000);
    this.timer ??= setTimeout(() => this.flush(), this.everyMs);
  }

  private flush(): void {
    this.timer = null;
    if (this.text === this.sent) return;
    this.sent = this.text;
    this.tell(this.text);
  }

  /** The message is finished (it arrives whole as an event) or the turn is over. */
  end(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.text = '';
    if (this.sent) this.tell('');
    this.sent = '';
  }
}

/** A receipt in one line, for places that only show an event's text. */
export function receiptLine(r: Receipt): string {
  const parts = [
    r.created.length > 0 ? `${r.created.length} new` : '',
    r.changed.length > 0 ? `${r.changed.length} changed` : '',
    r.removed.length > 0 ? `${r.removed.length} removed` : '',
  ].filter(Boolean);
  return `${r.undid ? 'Undone' : 'Files'}: ${parts.join(', ')}`;
}

/**
 * The agent's own plan for the job (it changes nothing): the owner watches it tick. Claude Code
 * has had two sets of tools for this; whichever the installed version offers is used, and a name
 * it doesn't know is simply not offered.
 */
const PLAN_TOOLS = ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'];
/** Read and research only: nothing that runs code or changes anything outside the agent's folder. */
const TALK_TOOLS = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', ...PLAN_TOOLS];
/** "Workspace" agents may also write files — --restricted confines file tools to their own folder. */
const WORKSPACE_TOOLS = [...TALK_TOOLS, 'Write', 'Edit'];
/**
 * "Full" agents may also run commands. Bash is never pre-allowed: each command passes the
 * daemon's policy check (a PreToolUse hook), and without the daemon it is denied.
 */
const FULL_TOOLS = [...WORKSPACE_TOOLS, 'Bash'];
/** Codex features agent runs never get: driving the screen or a browser, apps, plugins, goals. */
const CODEX_OFF = [
  'computer_use',
  'browser_use',
  'browser_use_external',
  'browser_use_full_cdp_access',
  'in_app_browser',
  'in_app_local_automation',
  'apps',
  'plugins',
  'remote_plugin',
  'skill_mcp_dependency_install',
  'goals',
  'realtime_conversation',
];
const RUN_TIMEOUT_MS = 30 * 60_000;
/** How long a risky action waits for the owner before it's declined (the agent is told to ask later). */
export const APPROVAL_WAIT_S = 10 * 60;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/;
/** Agents working on tasks or updates at the same time (the owner's own messages never wait). */
const MAX_BACKGROUND_RUNS = 3;
/** Updates arriving close together are answered in one turn. */
const NOTE_DEBOUNCE_MS = 1500;
/** Turns an agent may take on its own (answering updates) per hour, so a loop can't burn the plan. */
const MAX_NOTE_RUNS_PER_HOUR = 12;
/** Background work stops when the Claude 5-hour window is this full (the rest is the owner's). */
const QUOTA_RESERVE = 0.9;
/** The MCP server name agents see the company tools under. */
export const MCP_SERVER = 'offivelle';
/** A voice conversation with no turns for this long is over (its waiting process is closed). */
const VOICE_IDLE_MS = 10 * 60_000;
/** A process started ahead is replaced after this long, so what it knows about the team stays fresh. */
const READY_MS = 4 * 60_000;

export interface Attachment {
  name: string;
  mime: string;
  /** base64 */
  data: string;
}

/** What a run token stands for (on /mcp and the policy hook). */
export interface RunIdentity {
  agentId: string;
  runId: string;
  taskId?: string;
  /** Where the run works — the policy's "inside its folder". */
  cwd?: string;
  /** All of the agent's own folders (a project worktree and its home folder). */
  folders?: string[];
  /** Set once the run has read the web: from then on nothing risky is allowed without asking. */
  tainted?: boolean;
  /** Kinds of steering attempts found in outside content this run read (shown on approvals). */
  outside?: string[];
  /** The brain this run is on (installed tools may be limited to some brains). */
  brain?: 'claude' | 'codex' | 'ollama';
}

/** How the company (tasks, reports) plugs into runs. */
export interface RunnerHooks {
  /** Company tool names this agent may call. */
  mcpTools(agentId: string): string[];
  taskStarted(taskId: string): void;
  turnEnded(
    agentId: string,
    info: { taskId?: string; ok: boolean; lastText?: string; kind?: Job['kind'] },
  ): void;
}

/** What the chat shows when the owner presses "Explain simply" on an agent's Screen. */
export const EXPLAIN_ASK = 'Explain that simply, please.';
/** What the agent is asked then. It answers from its own memory of the job: no tools. */
/** How long a watched session may be silent in the middle of a step before it counts as stopped. */
const WATCHED_QUIET_MS = 60 * 60_000;

export const EXPLAIN_PROMPT =
  '(The owner pressed "Explain simply" on your screen.) Explain what you did in your last job, and why, for a person who has never written code. At most five short sentences in everyday words: what was made or changed, what it is for, and whether anything still needs their attention. No code, no file paths, no tool names, no lists, no headings. Answer in the language the owner writes in. Do not use any tools for this; do not change anything.';

/** Added to what the owner said out loud: their answer is read aloud by a voice. */
export const VOICE_NOTE =
  '(Said out loud in a voice conversation; your reply is read aloud. Answer in one to three short sentences of plain speech: no markdown, lists, tables, code or emoji. Answer first, then offer more instead of giving it all. Never read out file paths, links, code or long numbers; say what they are. If you need a tool first, say one short line before it, like "Checking now.")';

interface Job {
  /** owner = the owner's message; task = work from a colleague; note = answer updates from colleagues. */
  kind: 'owner' | 'task' | 'note' | 'dream';
  content: string;
  /** Saved attachments, relative to the agent's folder (`about`: what it is, for the agent). */
  files: Array<{ path: string; mime: string; about?: string }>;
  taskId?: string;
  /** Run this turn on this brain (set when switching away from a limited Claude plan). */
  brain?: Brain;
  /** A quick one-turn job (Task.quick): no company tools, low effort. */
  quick?: boolean;
}

/** What a turn runs on: Claude Code, Codex (ChatGPT plan), or a local model via Ollama. */
type Brain = 'claude' | 'codex' | 'ollama';

/**
 * Voice: the agent's next Claude process, started ahead and waiting for the owner's words
 * (stream-json input), so a spoken answer doesn't wait for Claude Code to start. It is still one
 * process per turn: the turn that takes it over owns its run token and files.
 */
interface Ready {
  child: ChildProcessWithoutNullStreams;
  /** Its command line without the stream-json input flags (the turn checks it still fits). */
  argv: string[];
  /** Names its run files (settings, MCP config). */
  fileId: string;
  identity: RunIdentity & { lastText?: string };
  token?: string;
  persona: string;
  sessionId: string;
  timer: NodeJS.Timeout;
}

/** The persona without the team's live status, which changes all the time. */
const role = (persona: string) => persona.replace(/# The team right now[\s\S]*?(?=\n# |$)/, '');

export function toolsFor(agent: AgentState): string {
  const tier =
    agent.toolTier === 'full' ? FULL_TOOLS : agent.toolTier === 'workspace' ? WORKSPACE_TOOLS : TALK_TOOLS;
  return tier.join(',');
}

/**
 * Claude Code options shared by every way an agent runs (one-shot turns and Remote Control):
 * restricted tools, only Offivelle Bots' own MCP server (if given), its persona, and the owner's
 * model/effort choice. Model aliases ("opus", "sonnet"…) always resolve to the newest model.
 */
export function runArgs(
  agent: AgentState,
  personaFile: string,
  opts: { mcpTools?: string[]; addDirs?: string[] } = {},
): string[] {
  const tools = toolsFor(agent);
  const preAllowed = agent.toolTier === 'full' ? WORKSPACE_TOOLS.join(',') : tools;
  const allowed = [preAllowed, ...(opts.mcpTools ?? []).map((t) => `mcp__${MCP_SERVER}__${t}`)].join(',');
  const effort = claudeEffort(agent);
  return [
    '--restricted',
    '--strict-mcp-config',
    '--tools',
    tools,
    '--allowedTools',
    allowed,
    '--append-system-prompt-file',
    personaFile,
    ...(opts.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
    ...(agent.model && agent.model !== 'default' ? ['--model', agent.model] : []),
    ...(effort && effort !== 'default' ? ['--effort', effort] : []),
  ];
}

/**
 * The effort to pass to Claude for this agent's model, per Claude Code's catalog: none for models
 * without effort levels (Haiku), and the nearest one the model has otherwise.
 */
export function claudeEffort(agent: AgentState): string | undefined {
  const wanted = agent.effort === 'ultra' ? 'max' : agent.effort;
  if (!wanted || wanted === 'default') return undefined;
  const { models, aliases } = claudeModels();
  const id = agent.model && agent.model !== 'default' ? (aliases[agent.model] ?? agent.model) : undefined;
  const info = id ? models.find((m) => m.id === id) : undefined;
  if (!info) return wanted;
  if (info.efforts.length === 0) return undefined;
  if (info.efforts.includes(wanted)) return wanted;
  const order = ['low', 'medium', 'high', 'xhigh', 'max'];
  const below = order.slice(0, order.indexOf(wanted) + 1).reverse();
  return below.find((e) => info.efforts.includes(e)) ?? info.efforts.at(-1);
}

/**
 * Codex options: the owner's config.toml is ignored (no plugins, notifiers or MCP servers
 * leak into agent runs), the OS sandbox enforces the ability tier, nothing waits for an
 * approval that can't be given, and "Default" means the owner's own Codex model and effort.
 */
export function codexArgs(
  agent: AgentState,
  opts: {
    mcpUrl?: string;
    persona?: string;
    writableDirs?: string[];
    local?: { model: string; engine?: 'ollama' | 'cluster' };
    /** Billed to the owner's OpenAI API key (read from OFFIVELLE_OPENAI_KEY), not their ChatGPT plan. */
    apiKey?: boolean;
  } = {},
): string[] {
  const defaults = codexDefaults();
  const local = opts.local;
  // "Default" is the owner's own Codex model and effort, as long as Codex still offers them.
  const wanted = pickCodexModel(
    {
      model: agent.model && agent.model !== 'default' ? agent.model : defaults.model,
      effort: agent.effort && agent.effort !== 'default' ? agent.effort : defaults.effort,
    },
    local ? [] : codexModels(),
  );
  // A local model runs through Codex's own Ollama provider: no ChatGPT, no web search.
  const model = local ? local.model : wanted.model;
  const effort = local ? undefined : wanted.effort;
  const sandbox =
    agent.toolTier === 'workspace' || agent.toolTier === 'full' ? 'workspace-write' : 'read-only';
  const { mcpUrl, persona, writableDirs = [] } = opts;
  return [
    '--json',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '-c',
    `sandbox_mode="${sandbox}"`,
    '-c',
    'approval_policy="never"',
    ...(local
      ? local.engine === 'cluster'
        ? clusterCodexArgs()
        : ['-c', 'model_provider="ollama"']
      : ['-c', 'web_search="live"']),
    ...(opts.apiKey && !local
      ? [
          '-c',
          // Codex's name for this provider; kept from before the rename (Codex keeps it with its sessions).
          'model_providers.myworld-openai.name="OpenAI (your API key)"',
          '-c',
          'model_providers.myworld-openai.base_url="https://api.openai.com/v1"',
          '-c',
          'model_providers.myworld-openai.env_key="OFFIVELLE_OPENAI_KEY"',
          '-c',
          'model_providers.myworld-openai.wire_api="responses"',
          '-c',
          'model_provider="myworld-openai"',
          // Commands the agent runs never see Offivelle Bots' variables (the key, the run token).
          '-c',
          'shell_environment_policy.exclude=["OFFIVELLE_*","*KEY*","*TOKEN*","*SECRET*"]',
        ]
      : []),
    ...CODEX_OFF.flatMap((f) => ['-c', `features.${f}=false`]),
    // The persona as developer instructions (JSON strings are valid TOML strings): nothing is
    // written into the agent's folder or a project repository.
    ...(persona ? ['-c', `developer_instructions=${JSON.stringify(persona)}`] : []),
    ...(writableDirs.length > 0 && sandbox === 'workspace-write'
      ? ['-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(writableDirs)}`]
      : []),
    ...(mcpUrl
      ? [
          '-c',
          `mcp_servers.${MCP_SERVER}.url="${mcpUrl}"`,
          '-c',
          `mcp_servers.${MCP_SERVER}.bearer_token_env_var="OFFIVELLE_RUN_TOKEN"`,
          // App actions may wait about a minute for the owner's OK inside the call.
          '-c',
          `mcp_servers.${MCP_SERVER}.tool_timeout_sec=180`,
        ]
      : []),
    ...(model ? ['-m', model] : []),
    ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
  ];
}

function safeName(name: string): string {
  const base = basename(name)
    .replace(/[^\w.-]+/g, '_')
    .slice(-80);
  return base || 'file';
}

function taskPrompt(task: Task, from: string, withTools: boolean): string {
  if (task.quick)
    return [
      `${from} gave you a quick first job (task id: ${task.id}):`,
      `**${task.title}**`,
      task.detail ?? '',
      '',
      "Do it yourself, right now, in this one reply — don't hire, delegate or ask questions first.",
      'Put the complete, finished result in your answer, in clear Markdown, ready to use.',
      'If you had to assume something, list it in one short line at the end.',
    ].join('\n');
  return [
    `${from} gave you a task (task id: ${task.id}):`,
    `**${task.title}**`,
    task.detail ?? '',
    '',
    'Do the work now. Save anything you make in your own folder.',
    withTools
      ? `When it's done, call complete_task with task_id "${task.id}", a short summary and the files you made. If you can't finish, say why in your answer.`
      : "When it's done, answer with a short summary and the files you made. If you can't finish, say why.",
  ].join('\n');
}

/**
 * Runs managed agents on the owner's installed, unmodified CLIs — `claude -p` or `codex exec`,
 * one process per turn, the conversation continued by session id, nothing running while idle.
 * Owner messages start at once; tasks and colleague updates share a few background slots.
 */
export class AgentRunner {
  /** Agents mid-turn (null while the turn is still starting). */
  private readonly active = new Map<string, ChildProcess | null>();
  private readonly activeJob = new Map<string, Job>();
  /** Jobs waiting for their agent (busy) or for a background slot, oldest first. */
  private readonly pending: Array<{ agentId: string; job: Job }> = [];
  /** Colleague updates not yet seen by the agent. */
  private readonly notes = new Map<string, string[]>();
  private readonly noteTimers = new Map<string, NodeJS.Timeout>();
  private readonly noteRuns = new Map<string, number[]>();
  /** Runs being stopped on purpose (task cancelled, Stop, kill switch) → what to tell the owner. */
  private readonly stopping = new Map<string, string>();
  /** Shutting down: nothing new starts and late output is dropped. */
  private stopped = false;
  private readonly sessionsFile = join(paths().runtime, 'sessions.json');
  /** agentId → Claude session id; `codex:<agentId>` → Codex thread id. */
  private sessions: Record<string, string> = {};
  /** Agents in a voice conversation, until when (each spoken turn extends it). */
  private readonly voiceUntil = new Map<string, number>();
  /** Their next turn's Claude process, started ahead (see Ready). */
  private readonly ready = new Map<string, Ready>();

  /** Set by the company (Office): tools, task start and turn-end callbacks. */
  hooks?: RunnerHooks;
  /** Where agents reach the company tools; unset = no company tools. */
  mcpUrl?: string;
  /** Where each step's details go (what it was given, what came back): the Screen shows them. */
  steps?: Steps;
  /** Undo: the agent's folders are remembered before each job that may change them. */
  checkpoints?: Checkpoints;
  /** The skills from the Library an agent has (library/skill.ts). */
  skills?: (agent: AgentState) => GrantedSkill[];
  readonly tokens = new RunTokens();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly secrets: readonly string[],
    /** argv prefixes for the CLIs; tests pass fakes. */
    private readonly command: readonly string[] = [process.env.OFFIVELLE_CLAUDE_BIN ?? 'claude'],
    private readonly codexCommand: readonly string[] = [codexBin()],
  ) {
    try {
      this.sessions = JSON.parse(readFileSync(this.sessionsFile, 'utf8')) as Record<string, string>;
    } catch {
      this.sessions = {};
    }
  }

  /** After a run on the ChatGPT plan: how much of the plan is used, as Codex itself recorded it. */
  private noteCodexLimits(agentId: string, runId: string, threadId: string | undefined): void {
    if (!threadId) return;
    const limits = codexLimits(codexHome(), threadId);
    if (!limits) return;
    this.emit({
      source: 'daemon',
      kind: 'quota',
      agentId,
      runId,
      data: {
        provider: 'codex',
        status: limits.reached ? 'rejected' : 'allowed',
        windows: limits.windows,
        ...(limits.plan ? { plan: limits.plan } : {}),
      },
    });
  }

  /** The job is over: say which files it changed (the Screen offers to undo them). */
  private giveReceipt(agentId: string): void {
    let receipt: Receipt | null | undefined;
    try {
      receipt = this.checkpoints?.finish(agentId);
    } catch (err) {
      note('checkpoints', err);
    }
    if (!receipt) return;
    this.emit({
      source: 'daemon',
      kind: 'receipt',
      agentId,
      runId: receipt.runId,
      text: receiptLine(receipt),
      data: { receipt },
    });
  }

  /** A step's details are a nicety: failing to keep one must never disturb the run. */
  private keepStep(agentId: string, runId: string | undefined, part: DetailPart): void {
    try {
      this.steps?.add(agentId, runId, part);
    } catch (err) {
      note('steps', err);
    }
  }

  isBusy(agentId: string): boolean {
    return this.active.has(agentId);
  }

  /** How this runner starts Claude Code and Codex (what a compatibility check must ask). */
  get commands(): { claude: readonly string[]; codex: readonly string[] } {
    return { claude: this.command, codex: this.codexCommand };
  }

  /**
   * More is coming for this agent without anyone asking: a turn is running or waiting, or notes
   * it hasn't read yet (an approval's answer, a colleague's result) will start one.
   */
  hasMoreComing(agentId: string): boolean {
    return (
      this.active.has(agentId) ||
      this.pending.some((p) => p.agentId === agentId) ||
      (this.notes.get(agentId)?.length ?? 0) > 0
    );
  }

  /** The agent's Claude session (what Remote Control resumes). */
  session(agentId: string): string | undefined {
    return this.sessions[agentId];
  }

  /** A Remote Control session reported its Claude session id: keep chat and remote on one conversation. */
  adoptSession(agentId: string, sessionId: string): void {
    if (this.sessions[agentId] === sessionId) return;
    this.sessions[agentId] = sessionId;
    this.saveSessions();
  }

  private emit(e: NewAgentEvent) {
    if (this.stopped) return;
    this.hub.publish(this.log.append(e));
  }

  private saveSessions() {
    if (this.stopped) return;
    try {
      mkdirSync(paths().runtime, { recursive: true });
      writeFileSync(this.sessionsFile, `${JSON.stringify(this.sessions, null, 2)}\n`, { mode: 0o600 });
    } catch {
      // next save tries again; a lost session id only means a fresh conversation
    }
  }

  private companyTools(agentId: string): string[] {
    return this.mcpUrl && this.hooks ? this.hooks.mcpTools(agentId) : [];
  }

  /**
   * Where the agent works and its freshly written persona. Every agent has a home folder (the
   * company brief, its inbox); an agent with a project works in its own git worktree of that
   * repository, on branch `offivelle/<id>`, with the home folder alongside.
   */
  prepare(
    agentId: string,
    override?: AgentState,
  ): { cwd: string; home: string; personaFile: string; persona: string } {
    const agent = override ?? this.log.state.agents[agentId];
    if (!agent) throw new HttpError(404, `unknown agent "${agentId}"`);
    const home = join(paths().home, 'workspaces', agentId);
    mkdirSync(join(home, 'inbox'), { recursive: true });
    const brief = readBrief();
    if (brief) writeFileSync(join(home, 'company-brief.md'), brief);
    const work = agent.project ? this.worktree(agentId, agent.project) : undefined;
    const personaDir = join(paths().home, 'personas');
    mkdirSync(personaDir, { recursive: true });
    const personaFile = join(personaDir, `${agentId}.md`);
    // Skills from the Library: a copy in the agent's own folder, and a line each in its instructions.
    let skills: GrantedSkill[] = [];
    try {
      skills = this.skills?.(agent) ?? [];
      syncSkills(home, skills);
    } catch (err) {
      note('skills', err);
      skills = [];
    }
    const persona = buildPersona(
      this.log.state,
      agent,
      this.companyTools(agentId),
      work ? { ...work, home } : undefined,
      skills.map((s) => ({
        name: s.name,
        description: s.description,
        // In a project the agent works elsewhere: name the file by its whole path.
        file: work ? join(home, 'skills', s.name, 'SKILL.md') : `skills/${s.name}/SKILL.md`,
      })),
    );
    writeFileSync(personaFile, persona);
    return { cwd: work?.path ?? home, home, personaFile, persona };
  }

  /**
   * The agent's own worktree of `repo` (created on first use) on branch offivelle/<id> — in
   * another world on this computer offivelle-<world>/<id>, so two worlds' agents never share one.
   */
  worktree(agentId: string, repo: string): { path: string; branch: string; repo: string } {
    const path = join(paths().home, 'worktrees', agentId);
    const branch = agentBranch(agentId);
    if (!existsSync(join(path, '.git'))) {
      if (!existsSync(join(repo, '.git'))) throw new HttpError(400, `${repo} is not a git repository`);
      mkdirSync(join(paths().home, 'worktrees'), { recursive: true });
      try {
        execFileSync('git', ['-C', repo, 'worktree', 'prune'], { stdio: 'ignore' });
        const exists = (() => {
          try {
            execFileSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', branch], {
              stdio: 'ignore',
            });
            return true;
          } catch {
            return false;
          }
        })();
        execFileSync(
          'git',
          ['-C', repo, 'worktree', 'add', ...(exists ? [path, branch] : ['-b', branch, path])],
          {
            stdio: 'pipe',
          },
        );
      } catch (err) {
        const e = err as { stderr?: Buffer; message: string };
        throw new HttpError(500, `couldn't make a worktree: ${e.stderr?.toString().trim() || e.message}`);
      }
    }
    return { path, branch, repo };
  }

  /** Absolute path of a file in the agent's inbox, if `name` is a plain file name. */
  inboxFile(agentId: string, name: string): string | null {
    if (safeName(name) !== name) return null;
    return join(paths().home, 'workspaces', agentId, 'inbox', name);
  }

  private runnable(agentId: string): AgentState {
    const agent = this.log.state.agents[agentId];
    if (!agent) throw new HttpError(404, `unknown agent "${agentId}"`);
    if (agent.kind !== 'managed') {
      throw new HttpError(400, `${agent.name} is an outside session — talk to it where it runs`);
    }
    return agent;
  }

  /**
   * The owner says something to an agent (optionally with images/files). Starts now or after the
   * current turn. `voice`: said out loud — the reply will be read aloud, so it should sound spoken.
   */
  send(
    agentId: string,
    content: string,
    attachments: Attachment[] = [],
    opts: { voice?: boolean } = {},
  ): { status: 'started' | 'queued' } {
    const agent = this.runnable(agentId);
    if (agent.remote) {
      throw new HttpError(
        409,
        `${agent.name} is in Remote Control right now — talk in the Claude app, or end that session`,
      );
    }

    if (this.log.state.killswitch) {
      throw new HttpError(423, 'Everything is stopped (kill switch) — release it first');
    }
    const { home } = this.prepare(agentId);
    const files: Array<{ name: string; path: string; mime: string }> = [];
    const given: Job['files'] = [];
    for (const a of attachments) {
      const bytes = Buffer.from(a.data, 'base64');
      if (bytes.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, `${a.name} is larger than 10 MB`);
      const name = `${Date.now()}-${safeName(a.name)}`;
      writeFileSync(join(home, 'inbox', name), bytes);
      files.push({ name: a.name, path: `inbox/${name}`, mime: a.mime });
      given.push({ path: `inbox/${name}`, mime: a.mime });
      // Word, Excel and PowerPoint: agents can't open them, so the words go beside them as text.
      try {
        const text = officeText(join(home, 'inbox', name), a.name);
        if (text) {
          writeFileSync(join(home, 'inbox', `${name}.txt`), text);
          given.push({
            path: `inbox/${name}.txt`,
            mime: 'text/plain',
            about: `the text of ${a.name} — read this one`,
          });
        }
      } catch (err) {
        given[given.length - 1] = {
          path: `inbox/${name}`,
          mime: a.mime,
          about: `couldn't be read as text: ${(err as Error).message}`,
        };
      }
    }

    this.emit({
      source: 'user',
      kind: 'message',
      agentId,
      text: clean(
        content || `(${files.length} attachment${files.length === 1 ? '' : 's'})`,
        300,
        this.secrets,
      ),
      data: { chat: { from: 'owner', content, ...(files.length > 0 ? { attachments: files } : {}) } },
    });

    if (opts.voice) this.voiceUntil.set(agentId, Date.now() + VOICE_IDLE_MS);
    return this.enqueue(agentId, {
      kind: 'owner',
      // The chat shows what was said; only the agent sees the note about speaking.
      content: opts.voice && content ? `${content}\n\n${VOICE_NOTE}` : content,
      files: given,
    });
  }

  /**
   * "Explain simply": the agent says in everyday words what its last job was. One short turn on
   * its own brain (it remembers the job, so nothing is sent anywhere new), without tools.
   */
  explain(agentId: string): { status: 'started' | 'queued' } {
    const agent = this.runnable(agentId);
    if (agent.remote)
      throw new HttpError(409, `${agent.name} is in Remote Control right now, so it can't answer here`);
    if (this.log.state.killswitch)
      throw new HttpError(423, 'Everything is stopped (kill switch) — release it first');
    this.emit({
      source: 'user',
      kind: 'message',
      agentId,
      text: EXPLAIN_ASK,
      // `explain` tells the Screen this is a question about the job, not a new job.
      data: { chat: { from: 'owner', content: EXPLAIN_ASK }, explain: true },
    });
    return this.enqueue(agentId, { kind: 'owner', content: EXPLAIN_PROMPT, files: [], quick: true });
  }

  /** A colleague (or the owner) gave this agent a task: show it in their chat and queue the work. */
  assign(task: Task, fromName: string, resumed = false): void {
    this.runnable(task.assigneeId);
    if (!resumed)
      this.emit({
        source: 'daemon',
        kind: 'message',
        agentId: task.assigneeId,
        taskId: task.id,
        text: clean(`Task from ${fromName}: ${task.title}`, 300, this.secrets),
        data: {
          chat: {
            from: 'colleague',
            name: fromName,
            content: `📋 **${task.title}**${task.detail ? `\n\n${task.detail}` : ''}`,
          },
        },
      });
    this.enqueue(task.assigneeId, {
      kind: 'task',
      taskId: task.id,
      ...(task.quick ? { quick: true } : {}),
      content: `${resumed ? 'Offivelle Bots restarted while you were on this task. Pick it up where you left off (check your folder for what you already made).\n\n' : ''}${taskPrompt(task, fromName, this.companyTools(task.assigneeId).includes('complete_task'))}`,
      files: [],
    });
  }

  /** Tell the owner a turn was cut short (shown in the chat with a "Send again" button). */
  private interrupted(agentId: string, why: string, runId?: string) {
    this.emit({
      source: 'daemon',
      kind: 'message',
      agentId,
      ...(runId ? { runId } : {}),
      text: `Interrupted: ${why}`,
      data: {
        chat: {
          from: 'agent',
          content: `⚠️ I was interrupted — ${why}. Send your message again, or tell me to continue.`,
        },
        retry: true,
      },
    });
    this.emit({
      source: 'daemon',
      kind: 'turn.ended',
      agentId,
      ...(runId ? { runId } : {}),
      activity: 'idle',
      outcome: 'interrupted',
    });
  }

  /**
   * After a restart: agents the log still shows mid-turn had their run cut off (the process is
   * gone). End those turns and say so, so nobody stays "thinking" forever.
   */
  recover(): string[] {
    const fixed: string[] = [];
    for (const a of Object.values(this.log.state.agents)) {
      if (a.kind !== 'managed' || a.remote || this.active.has(a.id)) continue;
      if (a.status === 'thinking' || a.status === 'working' || a.status === 'waiting') {
        this.interrupted(a.id, 'Offivelle Bots restarted while I was working');
        fixed.push(a.id);
      }
    }
    return fixed;
  }

  /**
   * Agents Offivelle Bots only watches (the owner's own Claude Code session, a Remote Control
   * session) report through their own hooks. When such a session is closed in the middle of a
   * step, no "finished" ever arrives and it would be shown as working for ever. After an hour
   * without a word from it, it is shown as idle again.
   */
  settleWatched(now = Date.now(), quietMs = WATCHED_QUIET_MS): string[] {
    const fixed: string[] = [];
    for (const a of Object.values(this.log.state.agents)) {
      if (a.kind === 'managed' && !a.remote) continue; // our own runs: `recover` and the run itself end those
      if (a.status !== 'thinking' && a.status !== 'working' && a.status !== 'waiting') continue;
      if (now - (a.lastEventAt ?? 0) < quietMs) continue;
      this.emit({
        source: 'daemon',
        kind: 'turn.ended',
        agentId: a.id,
        activity: 'idle',
        outcome: 'interrupted',
      });
      fixed.push(a.id);
    }
    return fixed;
  }

  /** Shutting down: close every running turn properly first, then stop. */
  shutdown(): void {
    for (const agentId of this.active.keys())
      this.interrupted(agentId, 'Offivelle Bots was shut down while I was working');
    this.stopAll();
  }

  /**
   * An update for an agent (a finished task, an approval decision). Shown in its chat at once;
   * the agent reads it on its next turn — which starts by itself, within the hourly limit.
   */
  notify(agentId: string, fromName: string, text: string): void {
    const agent = this.log.state.agents[agentId];
    if (agent?.kind !== 'managed') return;
    this.emit({
      source: 'daemon',
      kind: 'message',
      agentId,
      text: clean(`${fromName} → ${agent.name}: ${text}`, 300, this.secrets),
      data: { chat: { from: 'colleague', name: fromName, content: text } },
    });
    const list = this.notes.get(agentId) ?? [];
    list.push(`From ${fromName}: ${text}`);
    this.notes.set(agentId, list);
    this.scheduleNotes(agentId);
  }

  private scheduleNotes(agentId: string) {
    if (this.noteTimers.has(agentId)) return;
    const timer = setTimeout(() => {
      this.noteTimers.delete(agentId);
      if (!this.notes.get(agentId)?.length) return;
      // A queued or running turn will read them (and reschedule when it ends).
      if (this.active.has(agentId) || this.pending.some((p) => p.agentId === agentId)) return;
      if (this.log.state.agents[agentId]?.remote) return;
      const hourAgo = Date.now() - 60 * 60_000;
      const runs = (this.noteRuns.get(agentId) ?? []).filter((t) => t > hourAgo);
      if (runs.length >= MAX_NOTE_RUNS_PER_HOUR) {
        if (runs.length === MAX_NOTE_RUNS_PER_HOUR) {
          runs.push(Date.now()); // warn once per window
          this.emit({
            source: 'daemon',
            kind: 'alert',
            agentId,
            text: `${this.log.state.agents[agentId]?.name ?? agentId} has more updates — they'll read them with your next message (autopilot limit: ${MAX_NOTE_RUNS_PER_HOUR} turns an hour).`,
          });
        }
        this.noteRuns.set(agentId, runs);
        return;
      }
      runs.push(Date.now());
      this.noteRuns.set(agentId, runs);
      this.enqueue(agentId, { kind: 'note', content: '', files: [] });
    }, NOTE_DEBOUNCE_MS);
    timer.unref?.();
    this.noteTimers.set(agentId, timer);
  }

  private takeNotes(agentId: string): string[] {
    const list = this.notes.get(agentId) ?? [];
    this.notes.delete(agentId);
    return list;
  }

  private backgroundCount(): number {
    let n = 0;
    for (const job of this.activeJob.values()) if (job.kind !== 'owner') n++;
    return n;
  }

  private enqueue(agentId: string, job: Job): { status: 'started' | 'queued' } {
    this.pending.push({ agentId, job });
    this.pump();
    return { status: this.activeJob.get(agentId) === job ? 'started' : 'queued' };
  }

  /** Start whatever can start: owner messages first, then background work while slots are free. */
  /**
   * Why background work (tasks, updates) must wait right now, if it must: today's budget is
   * spent, or the Claude plan window is nearly used up — the rest is kept for the owner.
   */
  backgroundHold(): { reason: string; until: number } | null {
    const { company, today, quota } = this.log.state;
    const now = Date.now();
    const budget = company.dailyBudgetUsd ?? 0;
    if (budget > 0 && today.date === dayOf(now) && today.costUsd >= budget) {
      const midnight = new Date(now);
      midnight.setUTCHours(24, 0, 5, 0);
      return { reason: `today's budget of $${budget.toFixed(2)} is used up`, until: midnight.getTime() };
    }
    const five = quota?.windows?.five_hour;
    const resets = ((five?.resetsAt ?? quota?.resetsAt ?? 0) as number) * 1000;
    // With a fallback brain, a full Claude plan doesn't stop work: it moves to the fallback.
    // (With an API key there is no plan to run out of — the daily budget is the limit.)
    if (resets > now && !this.fallbackBrain() && this.billing('claude') === 'plan') {
      if (quota?.status === 'rejected') return { reason: 'the Claude plan limit is reached', until: resets };
      if (quota?.overage?.using)
        return {
          reason:
            "your Claude plan's included use is spent and runs are now billed as extra usage — background work waits so it doesn't add to your bill (your own messages still go through)",
          until: resets,
        };
      if ((five?.utilization ?? 0) >= QUOTA_RESERVE) {
        return {
          reason: `the Claude 5-hour window is ${Math.round((five?.utilization ?? 0) * 100)}% used (the rest is kept for you)`,
          until: resets,
        };
      }
    }
    return null;
  }

  /** How a brain is paid for: the owner's plan (default) or their API key (opt-in). */
  private billing(brain: Brain): 'plan' | 'api' {
    if (brain === 'ollama') return 'plan';
    return this.log.state.company.billing?.[brain] ?? 'plan';
  }

  /** The brain Claude agents switch to when the plan limit is reached (company setting), if usable. */
  private fallbackBrain(): Brain | null {
    const fb = this.log.state.company.fallback;
    return fb === 'codex' || fb === 'ollama' ? fb : null;
  }

  /** Is the Claude plan out of room for this job right now? */
  private claudeLimited(job: Job): boolean {
    if (this.billing('claude') === 'api') return false;
    const { quota } = this.log.state;
    const five = quota?.windows?.five_hour;
    const resets = ((five?.resetsAt ?? quota?.resetsAt ?? 0) as number) * 1000;
    if (resets <= Date.now()) return false;
    if (quota?.status === 'rejected') return true;
    // Background work leaves the last 10% for the owner — and never runs on paid extra usage.
    return job.kind !== 'owner' && ((five?.utilization ?? 0) >= QUOTA_RESERVE || !!quota?.overage?.using);
  }

  /** Which brain runs this turn: the agent's own, or the fallback while Claude is limited. */
  private brainFor(agent: AgentState, job: Job): Brain {
    if (job.brain) return job.brain;
    if (agent.provider === 'codex' || agent.provider === 'ollama') return agent.provider;
    const fb = this.fallbackBrain();
    return fb && this.claudeLimited(job) ? fb : 'claude';
  }

  private holdTimer?: NodeJS.Timeout;
  private lastHold = '';

  /** Tell the owner once why background work waits, and look again when the hold ends. */
  private noteHold(hold: { reason: string; until: number }) {
    if (this.lastHold !== hold.reason) {
      this.lastHold = hold.reason;
      this.emit({
        source: 'daemon',
        kind: 'alert',
        agentId: SYSTEM_AGENT_ID,
        text: `Tasks and updates wait: ${hold.reason}. They continue at ${new Date(hold.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}; your own messages still go through.`,
      });
    }
    if (!this.holdTimer) {
      this.holdTimer = setTimeout(
        () => {
          this.holdTimer = undefined;
          this.pump();
        },
        Math.max(1000, hold.until - Date.now()),
      );
      this.holdTimer.unref?.();
    }
  }

  private pump() {
    if (this.stopped) return;
    const hold = this.backgroundHold();
    if (!hold) this.lastHold = '';
    for (const owner of [true, false]) {
      for (let i = 0; i < this.pending.length; ) {
        const entry = this.pending[i];
        if (!entry) break;
        const { agentId, job } = entry;
        const { killswitch, paused } = this.log.state;
        // A paused agent (the flood guard) does no background work until the owner resumes them.
        const held = !!this.log.state.agents[agentId]?.held;
        const blocked =
          (job.kind === 'owner') !== owner ||
          this.active.has(agentId) ||
          killswitch ||
          (job.kind !== 'owner' && (paused || held || this.backgroundCount() >= MAX_BACKGROUND_RUNS));
        if (blocked) {
          i++;
          continue;
        }
        if (job.kind !== 'owner' && hold) {
          this.noteHold(hold);
          i++;
          continue;
        }
        this.pending.splice(i, 1);
        void this.run(agentId, job);
      }
    }
  }

  /**
   * The agent says it can't do something (shown in the chat), and the turn ends. `fix` names the
   * setup step that solves it, so the chat can offer a button instead of Terminal instructions.
   */
  private fail(agentId: string, runId: string, reason: string, fix?: SetupFix) {
    this.emit({
      source: 'daemon',
      kind: 'message',
      agentId,
      runId,
      text: clean(`I couldn't finish that: ${reason}`, 300, this.secrets),
      data: {
        chat: { from: 'agent', content: `⚠️ I couldn't finish that. (${clean(reason, 400, this.secrets)})` },
        ...(fix ? { fix } : {}),
      },
    });
    this.emit({ source: 'daemon', kind: 'turn.ended', agentId, runId, activity: 'idle', outcome: 'error' });
  }

  private async run(agentId: string, job: Job, retried = false): Promise<void> {
    const stored = this.log.state.agents[agentId];
    if (!stored) return;
    // Busy from here on (synchronously), so other jobs for this agent wait their turn.
    this.active.set(agentId, null);
    this.activeJob.set(agentId, job);
    const brain = this.brainFor(stored, job);
    // On a fallback brain the agent runs with that brain's defaults.
    const onBrain: AgentState =
      brain === stored.provider
        ? stored
        : { ...stored, provider: brain, model: 'default', effort: 'default' };
    // A quick job answers fast: low effort for this turn only.
    const agent: AgentState = job.quick ? { ...onBrain, effort: 'low' } : onBrain;
    const codex = brain !== 'claude'; // the Codex CLI: ChatGPT plan, or a local model via Ollama
    const local = brain === 'ollama';
    const runId = randomUUID();
    const done = (info: { ok: boolean; lastText?: string }) => {
      this.giveReceipt(agentId);
      this.active.delete(agentId);
      this.activeJob.delete(agentId);
      this.stopping.delete(agentId);
      if (!this.stopped)
        this.hooks?.turnEnded(agentId, {
          ...(job.taskId ? { taskId: job.taskId } : {}),
          kind: job.kind,
          ...info,
        });
      if (this.notes.get(agentId)?.length) this.scheduleNotes(agentId);
      this.pump();
      this.prestart(agentId);
    };

    const notes = this.takeNotes(agentId);
    if (job.kind === 'note' && notes.length === 0) {
      done({ ok: true });
      return;
    }

    this.emit({ source: 'daemon', kind: 'turn.started', agentId, runId, activity: 'think' });
    if (job.taskId) this.hooks?.taskStarted(job.taskId);
    if (brain !== stored.provider) {
      const label = brain === 'codex' ? 'Codex (your ChatGPT plan)' : here('a local model on this Mac');
      this.emit({
        source: 'daemon',
        kind: 'message',
        agentId,
        runId,
        text: `${stored.name} switched to ${label}: the Claude plan limit is reached`,
        data: {
          chat: {
            from: 'colleague',
            name: 'Offivelle Bots',
            content: `🔁 Your Claude plan's limit is reached, so this turn runs on ${label}. Back to Claude when it resets.`,
          },
        },
      });
    }

    let localModel: string | undefined;
    const engine = stored.engine === 'cluster' ? 'cluster' : 'ollama';
    if (local && engine === 'cluster') {
      const info = await clusterInfo(true);
      localModel = pickClusterModel(info, stored.provider === 'ollama' ? stored.model : undefined);
      if (!info.running || !localModel) {
        const reason = !info.supported
          ? 'Offivelle Cluster runs only on a Mac with an Apple chip — choose another brain in ⚙︎ Brains.'
          : !info.installed
            ? 'Offivelle Cluster is not set up yet — open ⚙︎ Brains to install it.'
            : !info.running
              ? 'Offivelle Cluster is not running — start it from its icon in the menu bar, or open ⚙︎ Brains.'
              : 'Offivelle Cluster has no model yet — open ⚙︎ Brains to add one.';
        this.fail(agentId, runId, reason, 'local-setup');
        done({ ok: false, lastText: reason });
        return;
      }
    } else if (local) {
      const info = await ollamaInfo(true);
      localModel = pickLocalModel(info, stored.provider === 'ollama' ? stored.model : undefined);
      if (!info.running || !localModel) {
        const reason = !info.installed
          ? 'The free local brain (Ollama) is not set up yet — open ⚙︎ Brains to set it up.'
          : !info.running
            ? 'Ollama is not running — open the Ollama app, or ⚙︎ Brains.'
            : info.models.length > 0
              ? 'The local models on this computer can’t use tools, which your team needs to work — open ⚙︎ Brains to download one that can.'
              : 'No local model is downloaded yet — open ⚙︎ Brains to download one.';
        this.fail(agentId, runId, reason, 'local-setup');
        done({ ok: false, lastText: reason });
        return;
      }
    }

    const api = this.billing(brain) === 'api';
    if (api) {
      const provider = brain === 'claude' ? 'anthropic' : 'openai';
      const budget = this.log.state.company.dailyBudgetUsd ?? 0;
      const { today } = this.log.state;
      const spent = today.date === dayOf(Date.now()) ? today.costUsd : 0;
      const reason = !brainKey(provider)
        ? `${brain === 'claude' ? 'Claude' : 'Codex'} is set to use an API key, but none is saved — add it in ⚙︎ Brains (or switch back to your plan).`
        : budget <= 0
          ? 'An API key needs a daily budget — set one in ⚙︎ Brains.'
          : spent >= budget
            ? `Today's API budget of $${budget.toFixed(2)} is used up (every turn costs real money with a key). Raise it, or wait until tomorrow.`
            : '';
      if (reason) {
        this.fail(agentId, runId, reason, 'api-key');
        done({ ok: false, lastText: reason });
        return;
      }
    }

    if (brain === 'codex' && !api) {
      const auth = await codexAuth(this.codexCommand);
      if (auth !== 'chatgpt') {
        const reason =
          auth === 'apikey'
            ? 'Codex is signed in with an API key, and Offivelle Bots only uses your ChatGPT plan — open ⚙︎ Brains and sign in with ChatGPT.'
            : 'ChatGPT is not connected yet — open ⚙︎ Brains and sign in with ChatGPT.';
        this.fail(agentId, runId, reason, 'codex-login');
        done({ ok: false, lastText: reason });
        return;
      }
    }

    if (brain === 'claude') {
      const auth = await claudeAuth(this.command);
      // With an API key only the program has to be there; the sign-in is the key.
      if (api ? auth.missing : !onClaudePlan(auth)) {
        const [reason, fix]: [string, SetupFix] = auth.missing
          ? [
              'Claude Code is not installed on this computer yet — open ⚙︎ Brains to install it.',
              'claude-install',
            ]
          : auth.loggedIn
            ? [
                'Claude Code is signed in to an Anthropic Console (API) account, which would bill API usage. Offivelle Bots only uses your Claude plan — open ⚙︎ Brains and sign in with your Claude subscription.',
                'claude-login',
              ]
            : [
                'Claude is not signed in — open ⚙︎ Brains to sign in (on claude.ai; Offivelle Bots never sees your login).',
                'claude-login',
              ];
        this.fail(agentId, runId, reason, fix);
        done({ ok: false, lastText: reason });
        return;
      }
    }

    let prepared: ReturnType<AgentRunner['prepare']>;
    try {
      prepared = this.prepare(agentId, agent);
    } catch (err) {
      const reason = (err as Error).message;
      this.fail(agentId, runId, reason);
      done({ ok: false, lastText: reason });
      return;
    }
    const { cwd, home, personaFile, persona } = prepared;
    // Before anything can change: remember the agent's folders, so this job can be undone.
    if (stored.toolTier === 'workspace' || stored.toolTier === 'full') {
      try {
        this.checkpoints?.take(agentId, runId, agentFolders(stored));
      } catch (err) {
        note('checkpoints', err);
      }
    }
    // Voice: a process started ahead takes this turn (with its run token and files). Any other
    // turn changes the conversation, so a process still waiting would be out of date.
    const ready = brain === 'claude' && !api && job.kind === 'owner' ? this.takeReady(agentId) : undefined;
    if (!ready) this.dropReady(agentId);
    const fileId = ready?.fileId ?? runId;
    const inProject = cwd !== home;
    const key = brain === 'claude' ? agentId : `${brain}:${agentId}`;
    const known = this.sessions[key];
    const remember = (id: string) => {
      if (this.sessions[key] === id) return;
      this.sessions[key] = id;
      this.saveSessions();
    };

    // The company tools and the policy check, reachable for this run only.
    // A quick job is done by the agent itself: no company tools (no hiring or delegating).
    const mcpTools = job.quick ? [] : this.companyTools(agentId);
    const gated = agent.toolTier === 'full' && !codex && !!this.mcpUrl;
    const identity: RunIdentity & { lastText?: string } = Object.assign(
      ready?.identity ?? { agentId, runId },
      {
        agentId,
        runId,
        cwd,
        brain,
        ...(inProject ? { folders: [cwd, home] } : {}),
        ...(job.taskId ? { taskId: job.taskId } : {}),
      },
    );
    const needsToken = mcpTools.length > 0 || gated;
    const token = needsToken ? (ready?.token ?? this.tokens.issue(identity)) : undefined;
    if (ready?.token && !needsToken) this.tokens.revoke(ready.token);
    let mcpConfig: string | undefined;
    let runSettings: string | undefined;
    // Attachments live in the home folder; agents working in a project see them by full path.
    const fileRef = (f: { path: string }) => (inProject ? join(home, f.path) : f.path);

    const parts: string[] = [];
    if (notes.length > 0) {
      parts.push(
        `Updates since your last turn:\n${notes.map((n) => `- ${n}`).join('\n')}`,
        job.kind === 'note'
          ? 'Decide what happens next (assign, follow up, or tell the owner). Keep your reply short — the owner reads it.'
          : '',
      );
    }
    if (job.content) parts.push(job.content);
    let prompt = parts.filter(Boolean).join('\n\n');

    let argv: string[];
    let env = cleanClaudeEnv();
    let parse: (raw: Record<string, unknown>, child: ChildProcess) => NewAgentEvent[];

    if (codex) {
      const images = job.files.filter((f) => IMAGE_MIME.test(f.mime));
      const others = job.files.filter((f) => !IMAGE_MIME.test(f.mime));
      if (images.length > 0) {
        prompt += `\n\nThe owner attached ${images.length === 1 ? 'an image' : `${images.length} images`} (you can see ${images.length === 1 ? 'it' : 'them'}).`;
      }
      if (others.length > 0) {
        prompt += `\n\nThe owner attached ${others.length === 1 ? 'a file' : 'files'}:\n${others.map((f) => `- ${fileRef(f)}${f.about ? ` (${f.about})` : ''}`).join('\n')}`;
      }
      argv = [
        ...this.codexCommand,
        'exec',
        ...(known ? ['resume'] : []),
        // Images first: `-i` takes several values, and the next flag ends the list.
        ...images.flatMap((f) => ['-i', join(home, f.path)]),
        ...codexArgs(agent, {
          ...(local && localModel ? { local: { model: localModel, engine } } : {}),
          ...(api ? { apiKey: true } : {}),
          ...(token && mcpTools.length > 0 && this.mcpUrl ? { mcpUrl: this.mcpUrl } : {}),
          persona,
          ...(inProject ? { writableDirs: [home] } : {}),
        }),
        ...(known ? [known] : []),
        '-',
      ];
      if (token) env = { ...env, OFFIVELLE_RUN_TOKEN: token };
      if (api) env = { ...env, OFFIVELLE_OPENAI_KEY: brainKey('openai') ?? '' };
      const ctx: CodexContext = {
        agentId,
        runId,
        cwd,
        secrets: this.secrets,
        started: new Map(),
        detail: (part) => this.keepStep(agentId, runId, part),
      };
      parse = (raw) => {
        const line = raw as CodexLine;
        if (line.type === 'thread.started' && line.thread_id) remember(line.thread_id);
        return normalizeCodex(line, ctx);
      };
    } else {
      if (job.files.length > 0) {
        const one = job.files.length === 1;
        prompt += `\n\nThe owner attached ${one ? 'a file' : 'files'} — open with the Read tool to see ${one ? 'it' : 'them'}:\n${job.files.map((f) => `- ${fileRef(f)}${f.about ? ` (${f.about})` : ''}`).join('\n')}`;
      }
      // With an API key: Claude Code asks this helper for it (a file only the daemon reads and
      // agents may not open), so the key is never in the environment its commands get.
      let keyHelper: string | undefined;
      if (api) {
        const keyFile = join(paths().runtime, `run-${fileId}.key`);
        mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
        writeFileSync(keyFile, brainKey('anthropic') ?? '', { mode: 0o600 });
        keyHelper = `cat '${keyFile}'`;
      }
      ({ argv, mcpConfig, runSettings } = this.claudeLaunch({
        agent,
        personaFile,
        fileId,
        ...(token ? { token } : {}),
        gated,
        mcpTools,
        ...(inProject ? { addDir: home } : {}),
        ...(keyHelper ? { keyHelper } : {}),
        budget: this.budgetCap(job, api),
        session: known ? { resume: known } : { id: ready?.sessionId ?? randomUUID() },
      }));
      const ctx: StreamContext = {
        agentId,
        runId,
        cwd,
        secrets: this.secrets,
        tools: new Map(),
        detail: (part) => this.keepStep(agentId, runId, part),
      };
      const writing = new Writing((text) => {
        if (!this.stopped) this.hub.tell({ t: 'writing', agentId, text: redact(text, this.secrets) });
      });
      parse = (raw, child) => {
        const line = raw as ClaudeStreamLine;
        if (line.type === 'system' && line.subtype === 'init') {
          if (line.session_id) remember(line.session_id);
          // Subscription mode must not silently bill an API key.
          if (!api && line.apiKeySource && line.apiKeySource !== 'none') {
            this.emit({
              source: 'daemon',
              kind: 'alert',
              agentId,
              runId,
              text: `Stopped: Claude reported an API key (${line.apiKeySource}) instead of your subscription login.`,
            });
            child.kill('SIGTERM');
          }
          // API mode must use the owner's key through Offivelle Bots' helper — nothing else.
          if (api && line.apiKeySource !== 'apiKeyHelper') {
            this.emit({
              source: 'daemon',
              kind: 'alert',
              agentId,
              runId,
              text: `Stopped: Claude did not use your API key (it reported ${line.apiKeySource ?? 'nothing'}).`,
            });
            child.kill('SIGTERM');
          }
          return [];
        }
        if (line.type === 'stream_event') {
          writing.take(line);
          return [];
        }
        // A finished message (or the end of the turn) replaces what was being written.
        if (line.type === 'assistant' || line.type === 'result') writing.end();
        return normalizeClaudeStream(line, ctx);
      };
    }

    if (this.stopping.has(agentId)) {
      // Stopped while starting up.
      if (ready) ready.child.kill('SIGTERM');
      if (token) this.tokens.revoke(token);
      if (mcpConfig) rmSync(mcpConfig, { force: true });
      if (runSettings) {
        rmSync(runSettings, { force: true });
        rmSync(runSettings.replace(/\.json$/, '.key'), { force: true });
      }
      const reason = this.stopping.get(agentId) as string;
      this.emit({
        source: 'daemon',
        kind: 'turn.ended',
        agentId,
        runId,
        activity: 'idle',
        outcome: 'interrupted',
      });
      done({ ok: false, lastText: reason });
      return;
    }
    const [bin = 'claude', ...args] = argv;
    // The process started ahead fits if nothing about the agent changed since (model, abilities, role…).
    const adopt = ready && ready.argv.join('\0') === argv.join('\0') && role(ready.persona) === role(persona);
    if (ready && !adopt) ready.child.kill('SIGTERM');
    const child = adopt ? ready.child : spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.active.set(agentId, child);
    let spawnError: NodeJS.ErrnoException | undefined;
    child.on('error', (err) => {
      spawnError = err;
    });
    child.stdin.on('error', () => {});
    child.stdin.end(
      adopt ? `${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n` : prompt,
    );

    let ended = false;
    let failedTurn = false;
    let lastText: string | undefined;
    let lastAlert = '';
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), RUN_TIMEOUT_MS);

    createInterface({ input: child.stdout }).on('line', (text) => {
      let raw: Record<string, unknown>;
      try {
        raw = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }
      for (const e of parse(raw, child)) {
        if (e.kind === 'turn.ended') {
          ended = true;
          failedTurn = e.outcome === 'error';
        }
        if (e.kind === 'alert' && e.text) lastAlert = e.text;
        const chat = (e.data as { chat?: { from?: string; content?: string } } | undefined)?.chat;
        // A small local model may write its tool call out as text: say what that means instead.
        const trouble =
          local && e.kind === 'message' && chat?.from === 'agent' && chat.content
            ? localTrouble(chat.content, engine, localModel)
            : null;
        if (trouble && chat) {
          chat.content = `⚠️ ${trouble}`;
          e.text = trouble;
        }
        if (e.kind === 'message' && chat?.from === 'agent') {
          lastText = chat.content;
          // What the agent last said is the "why" shown with its approval requests.
          identity.lastText = chat.content;
        }
        this.emit(e);
      }
    });

    const code: number | null = await new Promise((resolve) => {
      child.on('close', resolve);
      child.on('error', () => resolve(null));
    });
    clearTimeout(timer);
    // ChatGPT plan: Codex records how much of it is used; pass the figure on to the plan meter.
    if (codex && !local && !api) this.noteCodexLimits(agentId, runId, this.sessions[key]);
    if (token) this.tokens.revoke(token);
    if (mcpConfig) rmSync(mcpConfig, { force: true });
    if (runSettings) {
      rmSync(runSettings, { force: true });
      rmSync(runSettings.replace(/\.json$/, '.key'), { force: true });
    }

    // Claude stopped on the plan limit mid-turn: finish this turn on the fallback brain.
    const fb = this.fallbackBrain();
    if (
      brain === 'claude' &&
      fb &&
      !retried &&
      !this.stopping.has(agentId) &&
      (!ended || failedTurn) &&
      (this.log.state.quota?.status === 'rejected' ||
        /usage limit|rate limit|limit reached/i.test(`${stderr} ${lastAlert}`))
    ) {
      if (notes.length > 0) this.notes.set(agentId, [...notes, ...(this.notes.get(agentId) ?? [])]);
      this.active.delete(agentId);
      this.activeJob.delete(agentId);
      if (!ended) {
        this.emit({
          source: 'daemon',
          kind: 'turn.ended',
          agentId,
          runId,
          activity: 'idle',
          outcome: 'interrupted',
        });
      }
      return this.run(agentId, { ...job, brain: fb }, true);
    }

    const stopReason = this.stopping.get(agentId);
    if (stopReason !== undefined) {
      this.emit({
        source: 'daemon',
        kind: 'message',
        agentId,
        runId,
        text: stopReason,
        data: { chat: { from: 'agent', content: `⏹ ${stopReason}` } },
      });
      if (!ended) {
        this.emit({
          source: 'daemon',
          kind: 'turn.ended',
          agentId,
          runId,
          activity: 'idle',
          outcome: 'interrupted',
        });
      }
      done({ ok: false, lastText: stopReason });
      return;
    }

    // A conversation the CLI no longer has (Claude Code deletes old ones after about 30 days, and
    // a moved data folder loses them too): start a fresh one once. Claude Code then even reports
    // a finished turn ("error_during_execution") and says why only on stderr.
    const gone = ended
      ? failedTurn && lastText === undefined && /no conversation found/i.test(stderr)
      : /no conversation|not found|could not find|session|thread|rollout/i.test(stderr);
    if (known && !retried && gone) {
      delete this.sessions[key];
      this.saveSessions();
      if (notes.length > 0) this.notes.set(agentId, [...notes, ...(this.notes.get(agentId) ?? [])]);
      this.active.delete(agentId);
      this.activeJob.delete(agentId);
      return this.run(agentId, job, true);
    }
    if (!ended) {
      // (kept for older CLIs that end without a result line; handled above)
      if (
        known &&
        !retried &&
        /no conversation|not found|could not find|session|thread|rollout/i.test(stderr)
      ) {
        delete this.sessions[key];
        this.saveSessions();
        // Notes were already taken for this turn: put them back for the retry.
        if (notes.length > 0) this.notes.set(agentId, [...notes, ...(this.notes.get(agentId) ?? [])]);
        this.active.delete(agentId);
        this.activeJob.delete(agentId);
        return this.run(agentId, job, true);
      }
      // The program itself is missing: say which one in the owner's terms, with the way to fix it.
      const missing: [string, SetupFix] | null =
        spawnError?.code !== 'ENOENT'
          ? null
          : local
            ? [
                'The free local AI needs a small helper program (OpenAI’s open-source Codex) that isn’t on this computer yet — open ⚙︎ Brains to add it.',
                'local-setup',
              ]
            : codex
              ? [
                  'ChatGPT’s agent program (Codex) isn’t on this computer yet — open ⚙︎ Brains to install it.',
                  'codex-login',
                ]
              : ['Claude Code isn’t on this computer yet — open ⚙︎ Brains to install it.', 'claude-install'];
      const said = lastAlert || stderr.trim().split('\n').at(-1) || `exit code ${code}`;
      const reason = missing?.[0] ?? ((local && localTrouble(said, engine, localModel)) || said);
      this.fail(agentId, runId, reason, missing?.[1]);
      done({ ok: false, lastText: reason });
      return;
    }
    if (failedTurn && lastText === undefined) {
      // The turn ended with an error and the agent said nothing: tell the owner why.
      const reason = (local && localTrouble(lastAlert, engine, localModel)) || lastAlert || 'unknown error';
      this.emit({
        source: 'daemon',
        kind: 'message',
        agentId,
        runId,
        text: clean(`I couldn't finish that: ${reason}`, 300, this.secrets),
        data: { chat: { from: 'agent', content: `⚠️ I couldn't finish that. (${reason})` } },
      });
      done({ ok: false, lastText: reason });
      return;
    }
    done({ ok: !failedTurn, ...(lastText !== undefined ? { lastText } : {}) });
  }

  /**
   * Claude Code's command line for a turn, and its run files: the settings (the policy hook on
   * every tool call, or the API key helper) and the MCP config for the company tools.
   */
  private claudeLaunch(o: {
    agent: AgentState;
    personaFile: string;
    /** Names the run files. */
    fileId: string;
    token?: string;
    gated: boolean;
    mcpTools: string[];
    addDir?: string;
    keyHelper?: string;
    budget: string[];
    session: { resume: string } | { id: string };
  }): { argv: string[]; mcpConfig?: string; runSettings?: string } {
    const { token, gated, keyHelper } = o;
    let runSettings: string | undefined;
    let mcpConfig: string | undefined;
    if ((token && gated && this.mcpUrl) || keyHelper) {
      // Every tool call is checked by the daemon first; it waits for the owner on risky ones.
      runSettings = join(paths().runtime, `run-${o.fileId}.json`);
      mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
      writeFileSync(
        runSettings,
        JSON.stringify({
          ...(keyHelper ? { apiKeyHelper: keyHelper } : {}),
          ...(token && gated && this.mcpUrl
            ? {
                hooks: {
                  PreToolUse: [
                    {
                      matcher: '*',
                      hooks: [
                        {
                          type: 'http',
                          url: new URL('/v1/runs/hook', this.mcpUrl).toString(),
                          timeout: APPROVAL_WAIT_S + 30,
                          headers: { Authorization: `Bearer ${token}` },
                        },
                      ],
                    },
                  ],
                },
              }
            : {}),
        }),
        { mode: 0o600 },
      );
    }
    if (token && o.mcpTools.length > 0 && this.mcpUrl) {
      mcpConfig = join(paths().runtime, `mcp-${o.fileId}.json`);
      mkdirSync(paths().runtime, { recursive: true, mode: 0o700 });
      writeFileSync(
        mcpConfig,
        JSON.stringify({
          mcpServers: {
            [MCP_SERVER]: { type: 'http', url: this.mcpUrl, headers: { Authorization: `Bearer ${token}` } },
          },
        }),
        { mode: 0o600 },
      );
    }
    const argv = [
      ...this.command,
      '-p',
      '--output-format',
      'stream-json',
      // The reply as it is written, so the owner reads along instead of waiting for the end.
      '--include-partial-messages',
      '--verbose',
      '--permission-prompts',
      'none',
      ...runArgs(o.agent, o.personaFile, {
        mcpTools: mcpConfig ? o.mcpTools : [],
        ...(o.addDir ? { addDirs: [o.addDir] } : {}),
      }),
      ...(mcpConfig ? ['--mcp-config', mcpConfig] : []),
      ...(runSettings ? ['--settings', runSettings] : []),
      ...o.budget,
      ...('resume' in o.session ? ['--resume', o.session.resume] : ['--session-id', o.session.id]),
    ];
    return { argv, ...(mcpConfig ? { mcpConfig } : {}), ...(runSettings ? { runSettings } : {}) };
  }

  /**
   * The owner opened (or closed) a voice conversation with an agent. While it's open, the agent's
   * next Claude process is started ahead, so a spoken answer begins about a second sooner.
   */
  voice(agentId: string, on: boolean): void {
    this.runnable(agentId);
    if (!on) {
      this.voiceUntil.delete(agentId);
      this.dropReady(agentId);
      return;
    }
    this.voiceUntil.set(agentId, Date.now() + VOICE_IDLE_MS);
    this.prestart(agentId);
  }

  /** Whether a process is waiting for this agent's next turn (for tests and the doctor). */
  hasReady(agentId: string): boolean {
    return this.ready.has(agentId);
  }

  /**
   * Starts the agent's next Claude process now, waiting for the owner's words, when they're in a
   * voice conversation, free, and on their Claude plan (anything else runs the usual way).
   */
  private prestart(agentId: string) {
    if (this.stopped || this.ready.has(agentId) || this.active.has(agentId)) return;
    if ((this.voiceUntil.get(agentId) ?? 0) < Date.now()) {
      this.voiceUntil.delete(agentId);
      return;
    }
    const agent = this.log.state.agents[agentId];
    const owner: Job = { kind: 'owner', content: '', files: [] };
    if (
      agent?.kind !== 'managed' ||
      agent.remote ||
      this.log.state.killswitch ||
      this.brainFor(agent, owner) !== 'claude' ||
      this.billing('claude') !== 'plan'
    )
      return;
    let prepared: ReturnType<AgentRunner['prepare']>;
    try {
      prepared = this.prepare(agentId, agent);
    } catch {
      return;
    }
    const { cwd, home, personaFile, persona } = prepared;
    const inProject = cwd !== home;
    const fileId = randomUUID();
    const mcpTools = this.companyTools(agentId);
    const gated = agent.toolTier === 'full' && !!this.mcpUrl;
    const identity: RunIdentity & { lastText?: string } = {
      agentId,
      runId: '',
      cwd,
      ...(inProject ? { folders: [cwd, home] } : {}),
    };
    const token = mcpTools.length > 0 || gated ? this.tokens.issue(identity) : undefined;
    const known = this.sessions[agentId];
    const sessionId = known ?? randomUUID();
    const { argv } = this.claudeLaunch({
      agent,
      personaFile,
      fileId,
      ...(token ? { token } : {}),
      gated,
      mcpTools,
      ...(inProject ? { addDir: home } : {}),
      budget: this.budgetCap(owner),
      session: known ? { resume: known } : { id: sessionId },
    });
    const [bin = 'claude', ...args] = argv;
    const child = spawn(bin, [...args, '--input-format', 'stream-json'], {
      cwd,
      env: cleanClaudeEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => {
      this.dropReady(agentId);
      this.prestart(agentId);
    }, READY_MS);
    timer.unref?.();
    const ready: Ready = {
      child,
      argv,
      fileId,
      identity,
      persona,
      sessionId,
      timer,
      ...(token ? { token } : {}),
    };
    this.ready.set(agentId, ready);
    // It ended on its own while waiting (a crash, or signed out): the turn will start the usual way.
    child.once('exit', () => {
      if (this.ready.get(agentId) === ready) this.discard(agentId, ready);
    });
  }

  /** Hands the waiting process to the turn that starts now (it owns the token and files from here). */
  private takeReady(agentId: string): Ready | undefined {
    const ready = this.ready.get(agentId);
    if (!ready) return undefined;
    this.ready.delete(agentId);
    clearTimeout(ready.timer);
    if (ready.child.exitCode !== null || ready.child.signalCode !== null) {
      this.cleanupReady(ready);
      return undefined;
    }
    return ready;
  }

  private dropReady(agentId: string) {
    const ready = this.ready.get(agentId);
    if (ready) this.discard(agentId, ready);
  }

  private discard(agentId: string, ready: Ready) {
    if (this.ready.get(agentId) === ready) this.ready.delete(agentId);
    clearTimeout(ready.timer);
    if (ready.child.exitCode === null) ready.child.kill('SIGTERM');
    this.cleanupReady(ready);
  }

  private cleanupReady(ready: Ready) {
    if (ready.token) this.tokens.revoke(ready.token);
    rmSync(join(paths().runtime, `run-${ready.fileId}.json`), { force: true });
    rmSync(join(paths().runtime, `mcp-${ready.fileId}.json`), { force: true });
  }

  /** End an agent's current run: SIGTERM, then SIGKILL if it hasn't exited after 5 s. */
  private kill(agentId: string, reason: string) {
    if (!this.active.has(agentId)) return;
    this.stopping.set(agentId, reason);
    const child = this.active.get(agentId);
    if (!child) return; // still starting: it stops itself before spawning
    child.kill('SIGTERM');
    const force = setTimeout(() => {
      if (this.active.get(agentId) === child && child.exitCode === null) child.kill('SIGKILL');
    }, 5000);
    force.unref?.();
  }

  /** Background runs may spend at most what's left of today's budget (Claude stops itself there). */
  private budgetCap(job: Job, api = false): string[] {
    const budget = this.log.state.company.dailyBudgetUsd ?? 0;
    // On the plan the owner's own messages aren't capped; with an API key everything is.
    if ((job.kind === 'owner' && !api) || budget <= 0) return [];
    const { today } = this.log.state;
    const spent = today.date === dayOf(Date.now()) ? today.costUsd : 0;
    return ['--max-budget-usd', Math.max(0.05, budget - spent).toFixed(2)];
  }

  /**
   * The nightly tidy-up of company memory: the agent reads the day (journal, deliverables),
   * proposes durable memories (each still needs the owner's OK) and writes a short report.
   */
  dream(agentId: string, date: string): { status: 'started' | 'queued' } {
    this.runnable(agentId);
    if (this.pending.some((p) => p.agentId === agentId && p.job.kind === 'dream'))
      return { status: 'queued' };
    return this.enqueue(agentId, {
      kind: 'dream',
      files: [],
      content: [
        `Nightly memory tidy-up for ${date}. Don't start new work.`,
        `1. Use recall and read_note to read today's journal (Journal/${date}.md) and today's deliverables.`,
        "2. Use remember to propose up to 5 durable memories — facts about the business, decisions, the owner's preferences, lessons learned. Check with recall first and skip anything already in Memory.",
        '3. Reply with a short Markdown report: **Today** (3–6 bullets), **Proposed memories** (their titles), **Open loops** (unfinished work, questions for the owner). Cite notes as [[path]] links.',
      ].join('\n'),
    });
  }

  /** Stop a task: drop it from the queue, or end its run. */
  cancel(taskId: string): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i]?.job.taskId === taskId) this.pending.splice(i, 1);
    }
    for (const [agentId, job] of this.activeJob) {
      if (job.taskId === taskId) this.kill(agentId, 'Stopped — the task was cancelled.');
    }
  }

  /** The owner's Stop button: end what this agent is doing now (queued work stays queued). */
  stopAgent(agentId: string): boolean {
    const running = this.active.has(agentId);
    this.kill(agentId, 'Stopped by the owner.');
    return running;
  }

  /** One agent is paused (the flood guard): end what it is doing now; its background work waits (see pump). */
  pause(agentId: string, reason: string): void {
    this.kill(agentId, reason);
  }

  /** Kill switch: end every run now. Nothing new starts until it's released (see pump). */
  killAll(): number {
    for (const id of [...this.ready.keys()]) this.dropReady(id);
    const ids = [...this.active.keys()];
    for (const id of ids) this.kill(id, 'Stopped — the owner pressed the kill switch.');
    return ids.length;
  }

  /** The kill switch was released or Pause all lifted: start what's waiting. */
  resume(): void {
    this.pump();
  }

  stopAll(): void {
    this.stopped = true;
    if (this.holdTimer) clearTimeout(this.holdTimer);
    for (const id of [...this.ready.keys()]) this.dropReady(id);
    for (const child of this.active.values()) child?.kill('SIGTERM');
    this.pending.length = 0;
    for (const t of this.noteTimers.values()) clearTimeout(t);
    this.noteTimers.clear();
  }

  /** Forget an agent's conversation on both brains (next message starts fresh). */
  reset(agentId: string): void {
    this.dropReady(agentId);
    delete this.sessions[agentId];
    delete this.sessions[`codex:${agentId}`];
    delete this.sessions[`ollama:${agentId}`];
    this.saveSessions();
  }
}
