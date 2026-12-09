import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AgentState,
  Approval,
  type Automation,
  AutomationTrigger,
  BUILDER_AGENT_ID,
  type CreateTask,
  type DecideApproval,
  describeTrigger,
  EFFORTS,
  type Effort,
  HireRequest,
  libraryId,
  OWNER,
  PHONE_APPROVAL_HOURS,
  SYSTEM_AGENT_ID,
  type Task,
} from '@offivelle/protocol';
import { here, paths, REPO_ROOT } from '@offivelle/runtime';
import { openTasks } from '@offivelle/world-core';
import { agentFile } from './agent-files.ts';
import { fingerprintOf, highRiskOf } from './approval-guard.ts';
import type { AutomationIdentity, Automations, Proposal } from './automations/manager.ts';
import { CEO_AGENT_ID, catalog, checkHire, createAgent, HttpError, updateAgent } from './company.ts';
import { COMPUTER_TOOLS, type Computers } from './computer/computers.ts';
import type { CallResult, ToolImage } from './connectors/driver.ts';
import type { Connectors } from './connectors/manager.ts';
import { MAX_PICTURES } from './connectors/mcp-driver.ts';
import { outgoingSecrets, wrapOutside } from './connectors/untrusted.ts';
import { type Decision, OllamaDecider, QUESTIONS, type QuestionKind } from './decider.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';
import { findSkills } from './library/directory.ts';
import type { Library } from './library/manager.ts';
import { LIBRARY_ACTION, type LibraryTools } from './library/tools.ts';
import { type CompanyMaps, mapExplain, mapFind, mapOverview, mapPath } from './map/index.ts';
import { type Actor, canDecide } from './members.ts';
import { reflexModel } from './models.ts';
import { type CardVia, PhoneCards } from './phone-cards.ts';
import { classifyTool } from './policy.ts';
import { type AgentRunner, APPROVAL_WAIT_S, type RunIdentity } from './runner.ts';
import { hide as hideSaved, signIn } from './safe/signin.ts';
import type { Safe } from './safe/store.ts';
import { ollamaInfo, pickLocalModel } from './system.ts';
import type { Vault } from './vault.ts';

/** What the policy hook answers Claude: allow, deny, or no opinion (normal permissions apply). */
export interface GateResult {
  decision?: 'allow' | 'deny';
  reason: string;
}

type Waiting = (outcome: 'approve' | 'deny' | 'timeout' | 'gone') => void;

/** Where an answer came from, and what the person saw when they gave it. */
export interface DecideFrom {
  /** The fingerprint of the request as it was shown (a card on the phone, a window on the Mac). */
  fingerprint?: string;
  /** When the phone card they tapped was sent: an old one can't approve any more. */
  shownAt?: number;
  /** Answered away from the Mac: a Telegram button, a notification button, or the phone's own app. */
  phone?: 'telegram' | 'push' | 'web';
}

function toolSummary(tool: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const text =
    pick('command') || pick('file_path') || pick('notebook_path') || pick('url') || pick('path') || tool;
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

/** Positions that may hand out work to colleagues. */
const MANAGERS = new Set([
  'ceo',
  'coo',
  'chief-of-staff',
  'cfo',
  'hr-manager',
  'operations-manager',
  'project-manager',
  'product-manager',
]);
/** Positions that may ask the owner to approve a hire. */
const HIRERS = new Set(['ceo', 'coo', 'hr-manager']);
const MAX_OPEN_TASKS = 30;
const MAX_PENDING_HIRES = 20;
/**
 * The flood guard: one agent may have at most this many requests waiting for the owner, and open
 * at most this many in an hour. Past that it is paused instead of flooding the owner's phone: in
 * the Uber breach of 2022, 40 pushes in 30 minutes got one approved.
 */
const FLOOD_WAITING = 5;
const FLOOD_PER_HOUR = 10;
/** A test request nobody answers is closed after half an hour. */
const TEST_MS = 30 * 60_000;

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean | string>;
}

const str = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const LOCAL = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const TOOLS: Record<string, McpTool> = {
  team: {
    name: 'team',
    description:
      "Who works at the company right now: each agent's id, role, department, brain, status and current task, plus open tasks and hire requests waiting for the owner.",
    inputSchema: schema({}),
    annotations: READ_ONLY,
  },
  positions: {
    name: 'positions',
    description:
      'Every department and position you can hire for (ids, titles, one-line summaries). Pass department_id for one department.',
    inputSchema: schema({ department_id: str('Optional department id, e.g. "hr"') }),
    annotations: READ_ONLY,
  },
  my_tasks: {
    name: 'my_tasks',
    description: 'Your open tasks, and the status of tasks you gave to others.',
    inputSchema: schema({}),
    annotations: READ_ONLY,
  },
  report_progress: {
    name: 'report_progress',
    description:
      'Post a short progress note on one of your tasks (the owner and whoever assigned it can see it).',
    inputSchema: schema({ task_id: str('Task id'), note: str('One or two sentences') }, ['task_id', 'note']),
    annotations: LOCAL,
  },
  complete_task: {
    name: 'complete_task',
    description:
      'Mark one of your tasks done, with a short summary of the result and the files you made (paths in your folder). Whoever assigned it gets your summary.',
    inputSchema: schema(
      {
        task_id: str('Task id'),
        summary: str('What you did and the result, in a few sentences'),
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Files you made, relative to your folder',
        },
      },
      ['task_id', 'summary'],
    ),
    annotations: LOCAL,
  },
  ask_owner: {
    name: 'ask_owner',
    description:
      'Ask the owner (the human) a question only they can answer. It appears in your chat with them; continue with what you can meanwhile.',
    inputSchema: schema({ question: str('One clear question') }, ['question']),
    annotations: LOCAL,
  },
  assign_task: {
    name: 'assign_task',
    description:
      'Give a colleague a task. They start right away (or when free) and report back to you when done. Use the agent id from `team`.',
    inputSchema: schema(
      {
        assignee_id: str('Agent id from `team`'),
        title: str('Short task title'),
        details: str('What to do, what "done" looks like, and where to save results'),
      },
      ['assignee_id', 'title', 'details'],
    ),
    annotations: LOCAL,
  },
  cancel_task: {
    name: 'cancel_task',
    description: 'Cancel a task you assigned (stops it if it is running).',
    inputSchema: schema({ task_id: str('Task id'), reason: str('Why') }, ['task_id']),
    annotations: { ...LOCAL, destructiveHint: true },
  },
  map_find: {
    name: 'map_find',
    description:
      'Search the company Map by words: people, tasks, notes in the company memory, files anyone here made, the named pieces inside those files, and connected apps. It knows what colleagues made (whose folders you cannot open) and who made what for which task; for files in your own folder, searching them directly is quicker.',
    inputSchema: schema({ query: str('What to look for, in a few words') }, ['query']),
    annotations: READ_ONLY,
  },
  map_explain: {
    name: 'map_explain',
    description:
      'What one thing on the Map is connected to: who made a file and for which task, what it uses and what uses it, what a note links to. Give an id from map_find (in [brackets]) or a name.',
    inputSchema: schema({ what: str('An id from map_find, or a name') }, ['what']),
    annotations: READ_ONLY,
  },
  map_path: {
    name: 'map_path',
    description: 'How two things on the Map hang together: the shortest chain of links between them.',
    inputSchema: schema({ from: str('An id or a name'), to: str('An id or a name') }, ['from', 'to']),
    annotations: READ_ONLY,
  },
  map_overview: {
    name: 'map_overview',
    description:
      'What there is on the company Map: how much of each kind, the groups (departments, memory folders, each colleague’s files) and the most connected things in each.',
    inputSchema: schema({}),
    annotations: READ_ONLY,
  },
  recall: {
    name: 'recall',
    description:
      "Search the company's memory (the Offivelle Bots vault): approved memories, past deliverables and the journal. Use it before starting work that may have been done before.",
    inputSchema: schema({ query: str('What to look for, in a few words') }, ['query']),
    annotations: READ_ONLY,
  },
  read_note: {
    name: 'read_note',
    description:
      'Read one note from the company vault in full (a path from recall, e.g. "Memory/Brand voice.md").',
    inputSchema: schema({ path: str('Vault path of the note') }, ['path']),
    annotations: READ_ONLY,
  },
  remember: {
    name: 'remember',
    description:
      'Ask to keep something in company memory (facts, decisions, preferences, lessons). The owner approves it first; then every agent can recall it.',
    inputSchema: schema(
      {
        title: str('Short title, e.g. "Brand voice"'),
        note: str('The thing to remember, in a few clear sentences or a short list'),
        why: str('Why it matters'),
      },
      ['title', 'note'],
    ),
    annotations: LOCAL,
  },
  configure_agent: {
    name: 'configure_agent',
    description:
      "Set a colleague's model and effort to fit their work (e.g. a strong model and high effort for architecture, a fast one for simple research). Use model ids from the model list in your instructions. The owner sees every change.",
    inputSchema: schema(
      {
        agent_id: str('Agent id from `team`'),
        model: str('Model id, or "default"'),
        effort: str('low, medium, high, xhigh, max (Codex also ultra), or "default"', {
          enum: ['default', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
        }),
        reason: str('Why this fits their work (shown to the owner)'),
      },
      ['agent_id'],
    ),
    annotations: LOCAL,
  },
  test_automation: {
    name: 'test_automation',
    description:
      "Try a script exactly as an automation would run it: in a box, with no AI, reading connected apps through ./offivelle.mjs (`import { tool } from './offivelle.mjs'; await tool('<app>__<tool>', {...})`). Returns what it printed. Nothing is saved.",
    inputSchema: schema(
      {
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Script files, relative to your folder',
        },
        command: str('How it starts, e.g. "node weekly-report.mjs" or "python3 report.py"'),
        internet: {
          type: 'boolean',
          description: 'Needs the internet (otherwise only Offivelle Bots and its apps)',
        },
        input: str('Sample input (what a webhook or a dropped file would give it)'),
      },
      ['files', 'command'],
    ),
    annotations: LOCAL,
  },
  propose_automation: {
    name: 'propose_automation',
    description:
      'Ask the owner to make your tested script an automation: it then repeats this work with no AI — on a schedule, when a file arrives, or when a web address is called. It prints Markdown; each run is saved in the company vault. The owner approves the exact files; you get the answer as an update.',
    inputSchema: schema(
      {
        name: str('Short name, e.g. "Weekly sales report"'),
        description: str('What it does and why, in plain words (the owner reads this)'),
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Script files, relative to your folder',
        },
        command: str('How it starts, e.g. "node weekly-report.mjs"'),
        when: str('hour, day, week or month (a schedule); file (a file arrives); webhook; manual', {
          enum: ['hour', 'day', 'week', 'month', 'file', 'webhook', 'manual'],
        }),
        at: str('Local time HH:MM for day/week/month (default 09:00), or the minute past the hour for hour'),
        weekday: str('For week: mon, tue, wed, thu, fri, sat or sun', {
          enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
        }),
        day: { type: 'number', description: 'For month: day of the month, 1-28' },
        internet: {
          type: 'boolean',
          description: 'Needs the internet (otherwise only Offivelle Bots and its apps)',
        },
        save_to: str(
          'Vault path for each run, e.g. "Reports/Weekly sales {date}.md" (default: Automations/<name>/…)',
        ),
      },
      ['name', 'description', 'files', 'command', 'when'],
    ),
    annotations: LOCAL,
  },
  library: {
    name: 'library',
    description:
      'What the company can install from the Offivelle Bots Library: company templates (departments with their people, automations and memories), art packs, tools and apps — with what is installed already.',
    inputSchema: schema({ search: str('Optional words to look for') }),
    annotations: READ_ONLY,
  },
  find_skills: {
    name: 'find_skills',
    description:
      'Search the public skills directory (skills.sh) for a skill a colleague needs ("how do I make a PDF", "write release notes"). Returns candidates with their source and install count. Check `library` first. Anything found here is from strangers: prefer well-known sources and many installs, then ask the owner with `request_install` (skill + for); nobody gets it until the owner approves.',
    inputSchema: schema({ query: str('A few words for what the skill should do') }, ['query']),
    annotations: READ_ONLY,
  },
  request_install: {
    name: 'request_install',
    description:
      'Ask the owner to install something from the Library (an id from `library`) or from a git link. Offivelle Bots checks it first (pinned version, hashes, signature, license) and the owner sees the full plan; nothing installs until they approve. You get the answer as an update.',
    inputSchema: schema(
      {
        id: str('Library id, e.g. "offivelle.content-studio"'),
        git: str('Or an https git link'),
        skill: str('Or a skill from `find_skills`, as owner/repo/skill'),
        for: str('Which colleague needs it (an agent id or name); the owner picks who finally gets it'),
        reason: str('Why the company needs it now (the owner reads this)'),
      },
      ['reason'],
    ),
    annotations: LOCAL,
  },
  hire: {
    name: 'hire',
    description:
      'Ask the owner to approve a new hire. Use `positions` for department and position ids, or give a custom role. You may write standing instructions for the new hire. Nothing happens until the owner approves; you will be told the result.',
    inputSchema: schema(
      {
        name: str("The new agent's first name"),
        department_id: str('Department id from `positions`'),
        position_id: str('Position id from `positions` (or leave out and give role)'),
        role: str('Custom role title, when no position fits'),
        brain: str('Which AI runs them', { enum: ['claude', 'codex'] }),
        model: str('Model id from the model list in your instructions (leave out for the default)'),
        effort: str('How hard it thinks: low, medium, high, xhigh, max (Codex also ultra)', {
          enum: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
        }),
        abilities: str(
          '"talk" = research only; "workspace" = also writes files in its own folder; "full" = also runs commands (tests, builds, git) — risky ones wait for the owner',
          { enum: ['talk', 'workspace', 'full'] },
        ),
        works_in: str(
          '"own folder" (default), or "offivelle repo" = their own git branch of the Offivelle Bots code (engineers; they commit, the owner merges)',
          { enum: ['own folder', 'offivelle repo', 'my-world repo'] },
        ),
        instructions: str('Standing instructions for this hire: focus, standards, how to work (optional)'),
        reason: str('Why the company needs this hire now — the owner reads this'),
      },
      ['name', 'department_id', 'reason'],
    ),
    annotations: LOCAL,
  },
};

/** System 1 only acts when this sure — and only to make things stricter. */
const SYSTEM1_CONFIDENCE = 0.7;
/** In active mode a command waits at most this long for System 1. */
const SYSTEM1_WAIT_MS = 8000;

const newId = (prefix: string) => `${prefix}-${randomBytes(3).toString('hex')}`;
const localDate = (ts: number) => new Date(ts).toLocaleDateString('sv'); // YYYY-MM-DD, local time

/**
 * How the company works: tasks between agents, hire requests the owner approves, and the
 * company tools agents call (over MCP) to see the team and hand out work.
 */
/**
 * What one tool call gives back besides its text: pictures from a connected app or an installed
 * tool. The company's MCP endpoint (mcp.ts) opens this around a call and adds what it finds to
 * the answer.
 */
export const callExtras = new AsyncLocalStorage<{ images: ToolImage[] }>();

/** A bot's own computer: its tools are named `computer__…`, its approvals `computer:<agent id>`. */
export const COMPUTER_PREFIX = 'computer__';
export const COMPUTER_ACTION = 'computer:';
/** Signing in with a saved login: its own tool, its approvals `safe:<agent id>`. */
export const SIGN_IN_TOOL = `${COMPUTER_PREFIX}sign_in`;
export const SAFE_ACTION = 'safe:';
const hasComputer = (a: AgentState) => a.computer === 'box' || a.computer === 'box-ask';

export class Office {
  /** Risky actions waiting for the owner, by approval id. */
  private readonly waiting = new Map<string, Waiting>();
  /** Scripts that repeat agents' work with no AI (set once the daemon builds them). */
  automations?: Automations;
  /** Templates, packs, tools and apps to install (set once the daemon builds it). */
  library?: Library;
  /** The company Map (map/index.ts): agents ask it instead of opening files one by one. */
  maps?: CompanyMaps;
  /** Installed tools (MCP servers): their gateway (set once the daemon builds it). */
  libraryTools?: LibraryTools;
  /** The bots' own computers (computer/computers.ts). */
  computers?: Computers;
  /** Saved website logins bots may use without seeing them (safe/). */
  safe?: Safe;
  /** Buttons on the phone (Telegram, notifications): one-time, one request, and they expire. */
  readonly cards = new PhoneCards();
  /** When the owner last resumed an agent the flood guard paused (the hour is counted from then). */
  private readonly resumedAt = new Map<string, number>();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly runner: AgentRunner,
    /** The Offivelle Bots vault, when set up: company memory tools. */
    readonly vault?: Vault,
    /** Outside services the owner linked (their tools join the company tools). */
    readonly connectors?: Connectors,
    /** Offivelle Bots' own tokens: they never leave through a connector. */
    private readonly secrets: readonly string[] = [],
  ) {
    // Requests from runs that ended with the last daemon can't be answered any more.
    for (const a of Object.values(log.state.approvals)) {
      if (a.status === 'pending' && a.kind === 'test') this.closeTest(a, 'Closed — Offivelle Bots restarted');
      if (a.status === 'pending' && a.kind === 'tool') {
        this.saveApproval(
          { ...a, status: 'denied', decidedAt: Date.now(), note: 'Expired — Offivelle Bots restarted' },
          'approval.resolved',
          `Expired: ${a.title}`,
        );
      }
    }
    // Tasks whose runs were cut off by a restart: put them back in line (no duplicate messages).
    for (const t of Object.values(log.state.tasks)) {
      if (t.status !== 'running' && t.status !== 'queued') continue;
      if (!this.agent(t.assigneeId)) continue;
      if (t.status === 'running') this.saveTask({ ...t, status: 'queued', updatedAt: Date.now() });
      queueMicrotask(() => {
        try {
          this.runner.assign(this.state.tasks[t.id] ?? t, this.nameOf(t.createdBy), true);
        } catch {
          // the assignee can't run any more; leave the task for the owner
        }
      });
    }
    runner.hooks = {
      mcpTools: (agentId) => this.toolsFor(agentId).map((t) => t.name),
      taskStarted: (taskId) => this.taskStarted(taskId),
      turnEnded: (agentId, info) => this.turnEnded(agentId, info),
    };
  }

  private get state() {
    return this.log.state;
  }

  private agent(id: string): AgentState | undefined {
    return this.state.agents[id];
  }

  private nameOf(id: string): string {
    return id === OWNER ? 'the owner' : (this.agent(id)?.name ?? this.state.members[id]?.name ?? id);
  }

  canManage(agentId: string): boolean {
    const p = this.agent(agentId)?.positionId;
    return !!p && MANAGERS.has(p);
  }

  canHire(agentId: string): boolean {
    const p = this.agent(agentId)?.positionId;
    return !!p && HIRERS.has(p);
  }

  /** The company tools this agent may use, and the tools of apps the owner shared with it. */
  toolsFor(agentId: string, brain?: 'claude' | 'codex' | 'ollama'): McpTool[] {
    const names = ['team', 'positions', 'my_tasks', 'report_progress', 'complete_task', 'ask_owner'];
    if (this.vault) names.push('recall', 'read_note', 'remember');
    if (this.maps) names.push('map_find', 'map_explain', 'map_path', 'map_overview');
    if (this.canManage(agentId)) names.push('assign_task', 'cancel_task', 'configure_agent');
    if (this.canHire(agentId)) names.push('hire');
    const tier = this.agent(agentId)?.toolTier;
    if (this.automations && (tier === 'workspace' || tier === 'full'))
      names.push('test_automation', 'propose_automation');
    if (this.library && this.canManage(agentId)) names.push('library', 'find_skills', 'request_install');
    const me = this.agent(agentId);
    const apps = me?.kind === 'managed' ? (this.connectors?.toolsFor(agentId) ?? []) : [];
    // Installed tools, for the brain this run is on (the gateway checks again on every call).
    const installed =
      me?.kind === 'managed' && this.libraryTools
        ? this.libraryTools.toolsFor(me, brain ?? (me.provider === 'unknown' ? 'claude' : me.provider))
        : [];
    // Its own computer: the actions of its browser (the machine starts when one is first used).
    const computer =
      me?.kind === 'managed' && this.computers && hasComputer(me) && !this.state.killswitch
        ? COMPUTER_TOOLS.map((t) => ({
            name: `${COMPUTER_PREFIX}${t.name}`,
            description: `[Your own computer: a separate machine with a browser, nothing of the owner's is in it] ${t.description}${
              (t.acts || t.moves) && me.computer === 'box-ask'
                ? "\n(Needs the owner's OK. If they don't answer within a minute, you get the result later as a message — don't call it again.)"
                : ''
            }`,
            inputSchema: t.inputSchema,
            annotations: { title: `Your computer: ${t.title}`, readOnlyHint: !t.acts, openWorldHint: true },
          }))
        : [];
    // Saved logins this bot may use: one more action in its browser, which types them for it.
    const logins =
      computer.length > 0 && this.safe && !this.safe.locked ? this.safe.forAgent(me?.id ?? '') : [];
    if (logins.length > 0)
      computer.push({
        name: SIGN_IN_TOOL,
        description: [
          "[Your own computer] Sign in with a login the owner saved for you. Offivelle Bots types the username and password into the page for you; you never see them, and you never need to ask for them. Open the site's sign-in page and look at it first (browser_snapshot), then give the login and the refs of the two boxes. It is only typed on the login's own site. The first time, the owner may be asked.",
          'Saved logins you may use:',
          ...logins.map(
            (l) => `- ${l.id}: ${l.label} (${l.site})${l.usernameHint ? `, as ${l.usernameHint}` : ''}`,
          ),
        ].join('\n'),
        inputSchema: {
          type: 'object',
          properties: {
            login: { type: 'string', description: 'The saved login, e.g. login-1a2b3c4d' },
            username_ref: {
              type: 'string',
              description:
                'Ref of the username or email box (leave out if the page asks only for the password)',
            },
            password_ref: { type: 'string', description: 'Ref of the password box' },
            submit: { type: 'boolean', description: 'Press Enter after typing the password' },
          },
          required: ['login', 'password_ref'],
          additionalProperties: false,
        },
        annotations: {
          title: 'Your computer: sign in with a saved login',
          readOnlyHint: false,
          openWorldHint: true,
        },
      });
    return [...names.map((n) => TOOLS[n] as McpTool), ...apps, ...installed, ...computer];
  }

  /**
   * Signing in with a saved login (safe/signin.ts): the daemon types it, the bot never sees it.
   * The owner says yes the first time for each bot and login ("Always allow" keeps it so).
   */
  private async signInTool(who: RunIdentity, me: AgentState, args: Record<string, unknown>): Promise<string> {
    if (this.state.killswitch)
      throw new HttpError(423, 'Everything is stopped (the owner pressed the kill switch).');
    if (!hasComputer(me)) throw new HttpError(403, 'The owner has not given you a computer of your own.');
    const safe = this.safe;
    if (!safe || safe.locked)
      throw new HttpError(423, 'Saved logins are locked: the owner has to open Offivelle Bots.');
    const login = typeof args.login === 'string' ? args.login : '';
    const info = safe.forAgent(me.id).find((l) => l.id === login);
    if (!info) throw new HttpError(404, `There is no saved login “${login}” you may use.`);
    const req = {
      login,
      password_ref: String(args.password_ref ?? ''),
      ...(typeof args.username_ref === 'string' ? { username_ref: args.username_ref } : {}),
      ...(args.submit === true ? { submit: true } : {}),
    };
    if (info.trusted.includes(me.id)) {
      const computers = this.computers as Computers;
      const text = await signIn(
        safe,
        me.id,
        req,
        (tool, a) => computers.call(me.id, tool, a),
        (ref) => computers.inspectField(me.id, ref),
      ).catch((err) => {
        throw err instanceof HttpError
          ? err
          : new HttpError(400, hideSaved((err as Error).message, safe.values()));
      });
      return this.fromApp(who, me.name, { name: `${me.name}’s computer`, trusted: false }, 'Sign in', {
        text: hideSaved(text, safe.values()),
      });
    }
    return this.askOwner(who, me, SIGN_IN_TOOL, `Sign in to ${info.site} with “${info.label}”`, {
      connectionId: `${SAFE_ACTION}${me.id}`,
      connector: `${me.name}’s computer`,
      tool: `sign_in.${info.id}`,
      toolTitle: `Sign in to ${info.site} with the saved login “${info.label}”`,
      args: req,
    });
  }

  /** One action in the bot's own computer: looking is free; clicking and typing ask when the owner set it so. */
  private async computerTool(
    who: RunIdentity,
    me: AgentState,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const computers = this.computers as Computers;
    if (this.state.killswitch)
      throw new HttpError(423, 'Everything is stopped (the owner pressed the kill switch).');
    if (!hasComputer(me)) throw new HttpError(403, 'The owner has not given you a computer of your own.');
    const tool = COMPUTER_TOOLS.find((t) => `${COMPUTER_PREFIX}${t.name}` === name);
    if (!tool) throw new HttpError(403, `${name} isn't one of your tools`);
    const source = { name: `${me.name}’s computer`, trusted: false };
    const label = `${source.name} · ${tool.title}`;
    // Nothing it types, and no address it opens, may carry a key, a saved login or one of
    // Offivelle Bots' own tokens to a website: checked for every action, also the ones that only look.
    const saved = this.safe?.values() ?? [];
    const { block } = outgoingSecrets(args, [...this.secrets, ...saved]);
    if (block.length > 0)
      throw new HttpError(
        403,
        `Not allowed: this would send ${block.join(' and ')} to a website. Offivelle Bots never lets that leave. Remove it.`,
      );
    // With "ask first" on (a sign-in of the owner's may be in there), going to another page
    // waits for the owner too: an address can do things, and can carry what a page showed.
    if ((tool.acts || tool.moves) && me.computer === 'box-ask')
      return this.askOwner(who, me, name, label, {
        connectionId: `${COMPUTER_ACTION}${me.id}`,
        connector: source.name,
        tool: tool.name,
        toolTitle: tool.title,
        args,
      });
    const res = await computers.call(me.id, tool.name, args);
    // A page may show a saved login back (a "signed in as dana@…" banner): never to the bot.
    return this.fromApp(
      who,
      me.name,
      source,
      label,
      saved.length ? { ...res, text: hideSaved(res.text, saved) } : res,
    );
  }

  // ── Tasks ────────────────────────────────────────────────────────────────

  private saveTask(task: Task, text?: string) {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'task.state',
        agentId: task.assigneeId,
        taskId: task.id,
        ...(text ? { text } : {}),
        data: { task },
      }),
    );
  }

  /** Give an agent a task (from the owner or a manager agent). It runs as soon as the agent is free. */
  /** `quick`: a one-turn job from the owner's setup screen (see Task.quick) — never from agents. */
  createTask(input: CreateTask, createdBy: string, opts: { quick?: boolean } = {}): Task {
    const assignee = this.agent(input.assigneeId);
    if (!assignee) throw new HttpError(404, `no agent with id "${input.assigneeId}" — use team to see ids`);
    if (assignee.kind !== 'managed' || assignee.id === BUILDER_AGENT_ID) {
      throw new HttpError(400, `${assignee.name} runs outside Offivelle Bots and can't take tasks`);
    }
    if (assignee.id === createdBy) throw new HttpError(400, "you can't assign a task to yourself");
    if (assignee.remote)
      throw new HttpError(409, `${assignee.name} is in a Remote Control session right now`);
    if (openTasks(this.state).length >= MAX_OPEN_TASKS) {
      throw new HttpError(429, `there are already ${MAX_OPEN_TASKS} open tasks — wait for some to finish`);
    }
    const now = Date.now();
    const task: Task = {
      id: newId('task'),
      title: input.title,
      ...(input.detail ? { detail: input.detail } : {}),
      assigneeId: assignee.id,
      createdBy,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      ...(opts.quick && createdBy === OWNER ? { quick: true } : {}),
    };
    this.saveTask(task, `${this.nameOf(createdBy)} → ${assignee.name}: ${task.title}`);
    this.runner.assign(task, this.nameOf(createdBy));
    return task;
  }

  private taskStarted(taskId: string) {
    const task = this.state.tasks[taskId];
    if (task?.status !== 'queued') return;
    this.saveTask({ ...task, status: 'running', updatedAt: Date.now() });
  }

  private finish(task: Task, status: 'done' | 'failed' | 'cancelled', result: string, files?: string[]) {
    const done: Task = {
      ...task,
      status,
      result: result.slice(0, 8000),
      ...(files?.length ? { files } : {}),
      updatedAt: Date.now(),
    };
    const who = this.nameOf(task.assigneeId);
    const verb = status === 'done' ? 'finished' : status === 'failed' ? "couldn't finish" : 'stopped';
    this.saveTask(done, `${who} ${verb} “${task.title}”`);
    // Report back to the agent that asked for it (the owner sees it on the Tasks board).
    if (task.createdBy !== OWNER && this.agent(task.createdBy) && status !== 'cancelled') {
      const icon = status === 'done' ? '✅' : '⚠️';
      this.runner.notify(
        task.createdBy,
        who,
        `${icon} ${who} ${verb} “${task.title}” (${task.id}):\n${done.result}${this.deliveredText(done)}`,
      );
    }
  }

  /** What this agent is still waiting for before its open work can be called done, or null. */
  private waitingOn(agentId: string): string | null {
    const asked = Object.values(this.state.approvals).find(
      (a) => a.requestedBy === agentId && a.status === 'pending',
    );
    if (asked) return `Waiting for the owner's answer: ${asked.title}`;
    const given = Object.values(this.state.tasks).find(
      (t) => t.createdBy === agentId && (t.status === 'running' || t.status === 'queued'),
    );
    if (given) return `Waiting for ${this.nameOf(given.assigneeId)}: ${given.title}`;
    if (this.runner.hasMoreComing(agentId)) return 'Carrying on with the next step';
    return null;
  }

  /**
   * What a colleague delivered, for the agent that asked: short text files are quoted in full, so
   * a manager can check and pass on work it cannot open itself (each agent only reads its own
   * folder). Longer or other files are named.
   */
  private deliveredText(task: Task): string {
    if (!task.files?.length) return '';
    const who = this.nameOf(task.assigneeId);
    const agent = this.agent(task.assigneeId);
    const parts = [`\nFiles (in ${who}'s folder): ${task.files.join(', ')}`];
    let room = 6000;
    for (const file of task.files.slice(0, 5)) {
      if (!/\.(md|txt|csv|json|html?|css|js|ts|tsx|py|ya?ml|toml|xml|svg)$/i.test(file)) continue;
      // Only a regular file that really lies in the colleague's own folders (links followed first).
      const real = agentFile(agent, file);
      if (!real) continue;
      try {
        const size = statSync(real).size;
        if (size === 0 || size > room) continue;
        parts.push(`\n--- ${file} ---\n${readFileSync(real, 'utf8')}`);
        room -= size;
      } catch {
        // gone in the meantime: named above, not quoted
      }
    }
    return parts.join('\n');
  }

  private turnEnded(
    agentId: string,
    info: { taskId?: string; ok: boolean; lastText?: string; kind?: string },
  ) {
    if (info.kind === 'dream') {
      if (info.ok && info.lastText && this.vault) {
        const date = localDate(Date.now());
        const by = this.agent(agentId)?.name ?? agentId;
        void this.vault
          .create(
            `Journal/${date} — memory tidy-up.md`,
            `---\ntype: dream\ndate: ${date}\nby: ${by}\n---\n\n# Memory tidy-up, ${date}\n\n${info.lastText.trim()}\n`,
            `Memory tidy-up ${date}`,
          )
          .catch(() => undefined);
      }
      return;
    }
    // The turn belongs to a task, or (a turn started by an approval's answer or a colleague's
    // result) to the task this agent still has open.
    const task =
      (info.taskId ? this.state.tasks[info.taskId] : undefined) ??
      Object.values(this.state.tasks)
        .filter((t) => t.assigneeId === agentId && t.status === 'running')
        .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!task || (task.status !== 'running' && task.status !== 'queued')) return;
    // Finished without calling complete_task: its last answer is the result.
    if (!info.ok) {
      this.finish(task, 'failed', info.lastText?.trim() || 'The run stopped with an error.');
      return;
    }
    // Not finished while the agent still waits on someone: the owner's answer to a request, a
    // colleague working on a part of it, or a turn already on its way. Ending a turn with "I've
    // asked you to approve a hire" is a step, not the result.
    const waitingOn = this.waitingOn(agentId);
    if (waitingOn) {
      const said = info.lastText?.trim().split('\n')[0]?.slice(0, 300);
      this.saveTask({ ...task, progress: said || waitingOn, updatedAt: Date.now() });
      return;
    }
    const result = info.lastText?.trim() || 'Finished (no summary given).';
    // System 1 checks "is it really done?" first (active mode may mark it not finished).
    void this.system1Check(
      'done',
      task.assigneeId,
      `Task: ${task.title}\n${task.detail ?? ''}\n\nThe employee's last message:\n${result}`,
      task.title,
    ).then((s1) => {
      const latest = this.state.tasks[task.id];
      if (!latest || (latest.status !== 'running' && latest.status !== 'queued')) return;
      if (s1 && s1.choice === 'not_done' && s1.confidence >= this.system1Confidence()) {
        this.finish(
          latest,
          'failed',
          `System 1 thinks this isn't finished: ${s1.reason || '(no reason)'}\n\n${result}`,
        );
      } else {
        this.finish(latest, 'done', result);
      }
    });
  }

  // ── System 1: the fast local decision model ─────────────────────────────

  private deciderCache: { key: string; decider: OllamaDecider } | null = null;

  /** The model System 1 thinks with: the owner's choice, else the quickest decent one installed. */
  private async decider(evenWhenOff = false): Promise<OllamaDecider | null> {
    const c = this.state.company;
    if ((c.system1 ?? 'off') === 'off' && !evenWhenOff) return null;
    const info = await ollamaInfo();
    // It only answers short questions (risky? done?), so any local model will do: tool use isn't needed.
    const model =
      c.system1Model ||
      reflexModel(info.models.map((m) => m.id)) ||
      pickLocalModel(info) ||
      info.models[0]?.id;
    if (!model) return null;
    const key = `${model}:${!!c.system1KeepLoaded}`;
    if (this.deciderCache?.key !== key)
      this.deciderCache = { key, decider: new OllamaDecider(model, !!c.system1KeepLoaded) };
    return this.deciderCache.decider;
  }

  /** How sure System 1 must be before it acts (the owner tunes this from its track record). */
  private system1Confidence(): number {
    return this.state.company.system1Confidence ?? SYSTEM1_CONFIDENCE;
  }

  /** Ask System 1 something now, whatever its mode (the "try it" box). Nothing is recorded or acted on. */
  async trySystem1(kind: QuestionKind, text: string): Promise<Decision> {
    const decider = await this.decider(true);
    if (!decider) throw new Error('No local model yet: install one in Ollama first.');
    const q = QUESTIONS[kind];
    return decider.decide(q.question, q.options, text);
  }

  /**
   * Ask System 1 and record the answer. Shadow mode: answered in the background, never acted
   * on (returns null at once). Active: waits briefly; a slow or unclear answer counts as none.
   */
  private async system1Check(
    kind: QuestionKind,
    agentId: string,
    context: string,
    subject: string,
  ): Promise<Decision | null> {
    const mode = this.state.company.system1 ?? 'off';
    if (mode === 'off') return null;
    if (!(this.state.company.system1Checks ?? ['risk', 'done']).includes(kind)) return null;
    const ask = (async () => {
      const decider = await this.decider();
      if (!decider) return null;
      const q = QUESTIONS[kind];
      try {
        const d = await decider.decide(q.question, q.options, context);
        this.hub.publish(
          this.log.append({
            source: 'daemon',
            kind: 'decision',
            agentId,
            text: `System 1 (${kind}): ${d.choice} ${Math.round(d.confidence * 100)}% — ${subject}`.slice(
              0,
              300,
            ),
            data: {
              decision: {
                id: newId('dec'),
                kind,
                subject: subject.slice(0, 300),
                choice: d.choice,
                confidence: d.confidence,
                reason: d.reason,
                ms: d.ms,
                model: d.model,
                mode,
              },
            },
          }),
        );
        return d;
      } catch {
        return null;
      }
    })();
    if (mode === 'shadow') {
      void ask;
      return null;
    }
    const wait = this.state.company.system1WaitMs ?? SYSTEM1_WAIT_MS;
    return Promise.race([ask, new Promise<null>((r) => setTimeout(() => r(null), wait))]);
  }

  /** The owner says whether System 1 got one right (the basis for trusting it). */
  rateDecision(id: string, agree: boolean): void {
    this.hub.publish(
      this.log.append({
        source: 'user',
        kind: 'decision',
        agentId: SYSTEM_AGENT_ID,
        data: { feedback: { id, agree } },
      }),
    );
  }

  /** Recent System 1 answers with the owner's ratings, and how often it was right. */
  decisions(limit = 100) {
    interface Row {
      id: string;
      kind: string;
      subject: string;
      choice: string;
      confidence: number;
      reason: string;
      ms: number;
      model: string;
      mode: string;
      ts: number;
      agentId: string;
      agree?: boolean;
    }
    const events = this.log.recent(5000).filter((e) => e.kind === 'decision');
    const feedback = new Map<string, boolean>();
    for (const e of events) {
      const f = e.data?.feedback as { id?: string; agree?: boolean } | undefined;
      if (f?.id) feedback.set(f.id, !!f.agree);
    }
    const list: Row[] = [];
    for (const e of events) {
      const d = e.data?.decision as Omit<Row, 'ts' | 'agentId' | 'agree'> | undefined;
      if (!d?.id) continue;
      const agree = feedback.get(d.id);
      list.push({ ...d, ts: e.ts, agentId: e.agentId, ...(agree !== undefined ? { agree } : {}) });
    }
    list.sort((a, b) => b.ts - a.ts);
    const rated = list.filter((d) => d.agree !== undefined);
    // How often it was right at each level of confidence: the basis for choosing a threshold.
    const calibration = [0.5, 0.7, 0.8, 0.9].map((from, i, all) => {
      const to = all[i + 1] ?? 1.01;
      const inBand = rated.filter((d) => d.confidence >= from && d.confidence < to);
      return { from, rated: inBand.length, agreed: inBand.filter((d) => d.agree).length };
    });
    // The lowest threshold at which it was right at least 9 times in 10 (with enough ratings).
    const suggested = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95].find((t) => {
      const above = rated.filter((d) => d.confidence >= t);
      return above.length >= 8 && above.filter((d) => d.agree).length / above.length >= 0.9;
    });
    return {
      decisions: list.slice(0, limit),
      stats: {
        total: list.length,
        rated: rated.length,
        agreed: rated.filter((d) => d.agree).length,
        avgMs: list.length ? Math.round(list.reduce((a, d) => a + (d.ms || 0), 0) / list.length) : 0,
        calibration,
        ...(suggested !== undefined ? { suggestedConfidence: suggested } : {}),
      },
    };
  }

  // ── The nightly memory tidy-up ("dream") ────────────────────────────────

  private readonly dreamFile = join(paths().runtime, 'dream.json');
  private dreamTimer?: NodeJS.Timeout;

  private lastDream(): string {
    try {
      return (JSON.parse(readFileSync(this.dreamFile, 'utf8')) as { last?: string }).last ?? '';
    } catch {
      return '';
    }
  }

  /** Start the tidy-up now (the owner's button, or the nightly schedule). */
  dream(): { status: 'started' | 'queued' } {
    if (!this.vault) throw new HttpError(412, 'the Offivelle Bots vault is off');
    const ceo = this.agent(CEO_AGENT_ID);
    if (ceo?.kind !== 'managed') throw new HttpError(404, 'there is no CEO to do the tidy-up');
    const date = localDate(Date.now());
    try {
      mkdirSync(paths().runtime, { recursive: true });
      writeFileSync(this.dreamFile, `${JSON.stringify({ last: date })}\n`);
    } catch {
      // best effort
    }
    return this.runner.dream(ceo.id, date);
  }

  /** Once a night between 02:00 and 05:00 local time, if the owner switched it on. */
  startDreamSchedule(): void {
    const check = () => {
      if (!this.state.company.dream) return;
      const hour = new Date().getHours();
      if (hour < 2 || hour >= 5) return;
      if (this.lastDream() === localDate(Date.now())) return;
      try {
        this.dream();
      } catch {
        // no CEO or no vault yet
      }
    };
    this.dreamTimer = setInterval(check, 10 * 60_000);
    this.dreamTimer.unref?.();
  }

  // ── Safety switches (from the world, the CLI or the owner's phone) ─────────

  /** Kill switch: stop every run now and decline everything waiting. Released with false. */
  setKillswitch(engaged: boolean, via?: string): { engaged: boolean; stopped: number } {
    this.hub.publish(
      this.log.append({
        source: 'user',
        kind: 'killswitch',
        agentId: SYSTEM_AGENT_ID,
        text: `${engaged ? 'Kill switch: everything stopped' : 'Kill switch released'}${via ? ` (${via})` : ''}`,
        data: { engaged },
      }),
    );
    let stopped = 0;
    if (engaged) {
      stopped = this.runner.killAll();
      this.declineWaiting('Kill switch');
      void this.libraryTools?.stopAll();
    } else {
      this.runner.resume();
    }
    return { engaged, stopped };
  }

  /** Pause all: running turns finish; tasks and updates wait until resumed. */
  setPaused(paused: boolean, via?: string): { paused: boolean } {
    this.hub.publish(
      this.log.append({
        source: 'user',
        kind: 'killswitch',
        agentId: SYSTEM_AGENT_ID,
        text: `${paused ? 'Paused all background work' : 'Resumed background work'}${via ? ` (${via})` : ''}`,
        data: { paused },
      }),
    );
    if (!paused) this.runner.resume();
    return { paused };
  }

  cancelTask(taskId: string, by: string, reason?: string): Task {
    const task = this.state.tasks[taskId];
    if (!task) throw new HttpError(404, `no task "${taskId}"`);
    if (by !== OWNER && by !== task.createdBy && by !== CEO_AGENT_ID) {
      throw new HttpError(403, 'only whoever assigned a task (or the CEO) can cancel it');
    }
    if (task.status !== 'queued' && task.status !== 'running') {
      throw new HttpError(409, `“${task.title}” is already ${task.status}`);
    }
    this.runner.cancel(taskId);
    this.finish(task, 'cancelled', `Cancelled by ${this.nameOf(by)}${reason ? `: ${reason}` : ''}`);
    return this.state.tasks[taskId] as Task;
  }

  // ── Approvals ────────────────────────────────────────────────────────────

  private saveApproval(approval: Approval, kind: 'approval.created' | 'approval.resolved', text: string) {
    // A new request gets its fingerprint (what exactly will happen) and, if any, why it is high risk.
    if (kind === 'approval.created') approval = this.stamp(approval);
    // Decided: the buttons on the phone for it stop working.
    if (kind === 'approval.resolved' && approval.status !== 'pending') this.cards.forget(approval.id);
    // Who decided (the owner or a member) stays on the request, also through later updates.
    if (kind === 'approval.resolved' && approval.status !== 'pending' && !approval.decidedBy) {
      const by = this.decidingPerson ?? this.state.approvals[approval.id]?.decidedBy;
      if (by) approval = { ...approval, decidedBy: by };
    }
    this.hub.publish(
      this.log.append({ source: 'daemon', kind, agentId: approval.requestedBy, text, data: { approval } }),
    );
  }

  /**
   * The flood guard, before an agent opens a request for the owner. Too many waiting, or too many in
   * the last hour: the agent is paused (its run ends, background work waits), the owner hears it
   * once, and the agent is told why. While paused, every request is refused quietly.
   */
  private admit(agentId: string): void {
    const me = this.agent(agentId);
    if (!me) return;
    if (me.held) {
      throw new HttpError(
        429,
        "You are paused, so this was not sent. Don't ask again: the owner looks at what you asked and resumes you.",
      );
    }
    const now = Date.now();
    const since = Math.max(now - 3600_000, this.resumedAt.get(agentId) ?? 0);
    const mine = Object.values(this.state.approvals).filter((a) => a.requestedBy === agentId);
    const waiting = mine.filter((a) => a.status === 'pending').length;
    const lastHour = mine.filter((a) => a.createdAt > since).length;
    if (waiting < FLOOD_WAITING && lastHour < FLOOD_PER_HOUR) return;
    const why =
      waiting >= FLOOD_WAITING
        ? `${waiting} requests were already waiting`
        : `${lastHour} requests in the last hour`;
    updateAgent(this.log, this.hub, agentId, { held: `asked for the owner's OK too often (${why})` });
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'alert',
        agentId,
        text: `${me.name} is paused: they asked for your OK too often (${why}). Look at what they asked, then resume them on their card.`,
        data: { notice: 'flood', agentId },
      }),
    );
    this.runner.notify(
      agentId,
      'Offivelle Bots',
      `⏸ You are paused because you asked the owner for approval too often (${why}). Your request was not sent. Wait: the owner looks at what you asked and resumes you.`,
    );
    this.runner.pause(agentId, `Paused — ${me.name} asked for approval too often.`);
    throw new HttpError(
      429,
      `Paused: you asked the owner too often (${why}), so this was not sent. Stop asking; the owner looks at what you asked and resumes you.`,
    );
  }

  /**
   * Settings → Phone → "Send me a test approval": a harmless request that goes to the phone like a
   * real one (Telegram, notifications), so the owner can check they arrive. Answering it does
   * nothing. One at a time; closed after half an hour without an answer.
   */
  testApproval(): Approval {
    for (const a of Object.values(this.state.approvals)) {
      if (a.kind === 'test' && a.status === 'pending') this.closeTest(a, 'Replaced by a new test');
    }
    const approval: Approval = {
      id: newId('ask'),
      kind: 'test',
      requestedBy: SYSTEM_AGENT_ID,
      title: 'Test request — answering it does nothing',
      status: 'pending',
      createdAt: Date.now(),
    };
    this.saveApproval(approval, 'approval.created', 'Test request sent to your phone');
    const timer = setTimeout(() => {
      const a = this.state.approvals[approval.id];
      if (a?.status === 'pending') this.closeTest(a, 'No answer in 30 minutes');
    }, TEST_MS);
    timer.unref?.();
    return this.state.approvals[approval.id] ?? approval;
  }

  private closeTest(a: Approval, note: string) {
    this.saveApproval(
      { ...a, status: 'denied', decidedAt: Date.now(), note },
      'approval.resolved',
      `Test closed: ${note}`,
    );
  }

  /** The owner resumes an agent the flood guard paused (only on the Mac). */
  resumeAgent(agentId: string): void {
    const me = this.agent(agentId);
    if (!me) throw new HttpError(404, `unknown agent "${agentId}"`);
    if (!me.held) return;
    this.resumedAt.set(agentId, Date.now());
    updateAgent(this.log, this.hub, agentId, { held: '' });
    this.hub.publish(
      this.log.append({
        source: 'user',
        kind: 'message',
        agentId,
        text: `${me.name} was resumed by the owner`,
      }),
    );
    this.runner.resume();
  }

  /** The fingerprint and high-risk reason, from the request as it is stored (parsed, like the log does). */
  private stamp(approval: Approval): Approval {
    const parsed = Approval.safeParse(approval);
    // Shown again after a change: what the phone approved before no longer counts.
    const { highRisk: _old, phone: _phone, ...rest } = parsed.success ? parsed.data : approval;
    const risk = highRiskOf(rest, this.state);
    return { ...rest, fingerprint: fingerprintOf(rest, this.state), ...(risk ? { highRisk: risk } : {}) };
  }

  /**
   * Refuses an answer given for something other than what waits now: the request was replaced, or
   * what it points at (an automation's script) changed after it was shown.
   */
  private checkFingerprint(approval: Approval, seen?: string) {
    const now = fingerprintOf(approval, this.state);
    const changed = !!approval.fingerprint && approval.fingerprint !== now;
    // Shown again with its new code, so the owner (and the phone) can look at what it is now.
    if (changed) this.saveApproval(approval, 'approval.created', `Changed — look again: ${approval.title}`);
    if (changed || (seen && seen !== now)) throw new HttpError(409, 'This request changed — look again.');
  }

  requestHire(requestedBy: string, hire: HireRequest, reason?: string): Approval {
    checkHire(this.log, hire);
    const pending = Object.values(this.state.approvals).filter((a) => a.status === 'pending');
    if (pending.length >= MAX_PENDING_HIRES) {
      throw new HttpError(429, `${pending.length} requests are already waiting for the owner`);
    }
    const dept =
      this.state.departments[hire.departmentId]?.name ??
      catalog.departments.find((d) => d.id === hire.departmentId)?.name ??
      hire.departmentId;
    const position = hire.positionId
      ? catalog.departments
          .find((d) => d.id === hire.departmentId)
          ?.positions.find((p) => p.id === hire.positionId)?.title
      : undefined;
    const approval: Approval = {
      id: newId('ask'),
      kind: 'hire',
      requestedBy,
      title: `Hire ${hire.name} as ${position ?? hire.role} (${dept})`,
      ...(reason ? { reason: reason.slice(0, 1000) } : {}),
      hire,
      status: 'pending',
      createdAt: Date.now(),
    };
    this.saveApproval(
      approval,
      'approval.created',
      `${this.nameOf(requestedBy)} asks you: ${approval.title}`,
    );
    return approval;
  }

  /** The person deciding right now (recorded on the approval). */
  private decidingPerson?: string;

  decide(
    id: string,
    decision: 'approve' | 'deny' | 'always',
    note?: string,
    args?: Record<string, string>,
    actor?: Actor,
    install?: DecideApproval['install'],
    from: DecideFrom = {},
  ): Approval {
    const approval = this.state.approvals[id];
    if (!approval) throw new HttpError(404, `no request "${id}"`);
    if (approval.status !== 'pending') throw new HttpError(409, `already ${approval.status}`);
    if (actor && !canDecide(actor, approval, this.agent(approval.requestedBy)?.departmentId)) {
      throw new HttpError(
        403,
        `This one is for ${approval.kind === 'hire' || approval.kind === 'install' || approval.kind === 'automation' ? 'the owner or an admin' : "a manager of that agent's department"}.`,
      );
    }
    this.checkFingerprint(approval, from.fingerprint);
    // An old button on the phone can't approve: the request keeps waiting (declining is always fine).
    const hours = this.state.company.phoneApprovalHours ?? PHONE_APPROVAL_HOURS;
    if (from.shownAt !== undefined && decision !== 'deny' && Date.now() - from.shownAt > hours * 3600_000) {
      throw new HttpError(
        410,
        here(
          `This button is more than ${hours} hours old, so it can't approve any more. The request still waits for you: open it again, or decide it on the Mac.`,
        ),
      );
    }
    // The test from Settings → Phone: the answer arrived, and nothing else happens.
    if (approval.kind === 'test') {
      const where = from.phone
        ? { telegram: 'from Telegram', push: 'from a notification', web: 'from the phone' }[from.phone]
        : here('on the Mac');
      const status = decision === 'deny' ? 'denied' : 'approved';
      this.saveApproval(
        {
          ...approval,
          status,
          decidedAt: Date.now(),
          note: `Test only — answered ${where}, nothing happened`,
          ...(actor ? { decidedBy: actor.role === 'owner' ? 'the owner' : actor.name } : {}),
        },
        'approval.resolved',
        `Test request answered ${where} — it works`,
      );
      return this.state.approvals[approval.id] as Approval;
    }
    // High risk, approved on the phone: it waits for a confirm on the Mac (unless the owner turned that off).
    if (
      from.phone &&
      decision !== 'deny' &&
      approval.highRisk &&
      this.state.company.phoneConfirmHighRisk !== false
    ) {
      if (approval.phone) return approval;
      this.saveApproval(
        { ...approval, phone: { at: Date.now(), via: from.phone } },
        'approval.resolved',
        here(`Approved on the phone — confirm it on the Mac: ${approval.title}`),
      );
      return this.state.approvals[approval.id] ?? approval;
    }
    this.decidingPerson = actor && actor.role !== 'owner' ? actor.name : actor ? 'the owner' : undefined;
    try {
      const decided = this.decideNow(approval, decision, note, args, install);
      // The saved request (with who decided), as everyone else sees it.
      return this.state.approvals[approval.id] ?? decided;
    } finally {
      this.decidingPerson = undefined;
    }
  }

  private decideNow(
    approval: Approval,
    decision: 'approve' | 'deny' | 'always',
    note?: string,
    args?: Record<string, string>,
    install?: DecideApproval['install'],
  ): Approval {
    if (approval.kind === 'tool') return this.decideTool(approval, decision, note);
    if (approval.kind === 'action') return this.decideAction(approval, decision, note, args);
    if (approval.kind === 'automation') return this.decideAutomation(approval, decision, note);
    if (approval.kind === 'install') return this.decideInstall(approval, decision, note, install);
    if (decision === 'always') decision = 'approve';
    let outcome: string | undefined;
    let status: Approval['status'] = decision === 'approve' ? 'approved' : 'denied';
    if (decision === 'approve' && approval.hire) {
      try {
        const { project, ...hire } = approval.hire;
        const res = createAgent(this.log, this.hub, hire);
        if (project) updateAgent(this.log, this.hub, res.id, { project });
        outcome = res.id;
      } catch (err) {
        status = 'denied';
        note = `Couldn't hire: ${(err as Error).message}`;
      }
    }
    const decided: Approval = {
      ...approval,
      status,
      decidedAt: Date.now(),
      ...(note ? { note } : {}),
      ...(outcome ? { outcome } : {}),
    };
    this.saveApproval(
      decided,
      'approval.resolved',
      `${status === 'approved' ? 'Approved' : 'Declined'}: ${approval.title}`,
    );
    // Hires change the plan, so the requester hears back; memories are simply saved (or not).
    if (approval.kind === 'hire' && this.agent(approval.requestedBy)) {
      this.runner.notify(
        approval.requestedBy,
        'the owner',
        status === 'approved'
          ? `✅ The owner approved: ${approval.title}. Their agent id is "${outcome}" — you can assign_task to them now.`
          : `❌ The owner declined: ${approval.title}${note ? ` — “${note}”` : ''}.`,
      );
    }
    return decided;
  }

  /**
   * A button on a phone card (Telegram, a notification): it stands for one request, as it was shown,
   * at one time. `approvalId`, when given, must be the card's own request.
   */
  decideCard(
    cardId: string,
    decision: 'approve' | 'deny' | 'always',
    via: CardVia,
    approvalId?: string,
    actor?: Actor,
  ): Approval {
    const card = this.cards.get(cardId);
    if (!card || card.via !== via || (approvalId && card.approvalId !== approvalId)) {
      const gone = this.state.approvals[card?.approvalId ?? approvalId ?? ''];
      if (gone && gone.status !== 'pending') throw new HttpError(409, `already ${gone.status}`);
      throw new HttpError(404, 'This button doesn’t work any more — open the request again.');
    }
    return this.decide(card.approvalId, decision, undefined, undefined, actor, undefined, {
      ...(card.fingerprint ? { fingerprint: card.fingerprint } : {}),
      shownAt: card.at,
      phone: via,
    });
  }

  /** Approve (or decline) everything waiting. On the phone, high-risk requests are never in "approve all". */
  decideAll(decision: 'approve' | 'deny', phone?: 'web'): Approval[] {
    const out: Approval[] = [];
    for (const a of Object.values(this.state.approvals)
      .filter((x) => x.status === 'pending')
      .sort((x, y) => x.createdAt - y.createdAt)) {
      if (phone && decision === 'approve' && a.highRisk) continue;
      try {
        out.push(
          this.decide(a.id, decision, undefined, undefined, undefined, undefined, phone ? { phone } : {}),
        );
      } catch {
        // changed meanwhile (shown again) or already decided: the rest still go through
      }
    }
    return out;
  }

  // ── The Front Desk: risky actions wait for the owner ─────────────────────

  private decideTool(approval: Approval, decision: 'approve' | 'deny' | 'always', note?: string): Approval {
    const status = decision === 'deny' ? 'denied' : 'approved';
    const signature = approval.tool?.signature;
    if (decision === 'always' && signature) {
      const agent = this.agent(approval.requestedBy);
      if (agent && !agent.allow?.includes(signature)) {
        updateAgent(this.log, this.hub, agent.id, { allow: [...(agent.allow ?? []), signature] });
      }
    }
    const decided: Approval = {
      ...approval,
      status,
      decidedAt: Date.now(),
      ...(note
        ? { note }
        : decision === 'always' && signature
          ? { note: `Always allowed: ${signature}` }
          : {}),
    };
    this.saveApproval(
      decided,
      'approval.resolved',
      `${status === 'approved' ? 'Approved' : 'Declined'}: ${approval.tool?.summary ?? approval.title}`,
    );
    this.waiting.get(approval.id)?.(status === 'approved' ? 'approve' : 'deny');
    return decided;
  }

  /** Decline every risky action and app action that's waiting (kill switch, Stop) — for one agent or all. */
  declineWaiting(note: string, agentId?: string): void {
    for (const a of Object.values(this.state.approvals)) {
      if (a.status !== 'pending' || (agentId && a.requestedBy !== agentId)) continue;
      if (a.kind === 'tool') this.decideTool(a, 'deny', note);
      if (a.kind === 'action') this.decideAction(a, 'deny', note);
    }
  }

  /**
   * The policy check before each tool call of a Full agent. Everyday work in its folder runs;
   * forbidden things never do; anything else waits at the Front Desk for the owner.
   */
  async gate(
    who: RunIdentity & { lastText?: string },
    payload: { tool_name?: string; tool_input?: Record<string, unknown> },
    gone: AbortSignal,
  ): Promise<GateResult> {
    const agent = this.agent(who.agentId);
    if (!agent) return { decision: 'deny', reason: 'Unknown agent.' };
    if (this.state.killswitch)
      return { decision: 'deny', reason: 'Everything is stopped (the owner pressed the kill switch).' };
    const tool = payload.tool_name ?? '';
    const input = payload.tool_input ?? {};
    if (tool === 'WebFetch' || tool === 'WebSearch') who.tainted = true;
    const verdict = classifyTool(tool, input, who.folders ?? who.cwd ?? '');
    let flagged: Decision | null = null;
    if (verdict.risk === 'read' || verdict.risk === 'routine') {
      if (tool !== 'Bash') return { reason: verdict.why };
      // System 1's second opinion on everyday commands: in shadow it only watches; in active
      // mode a confident "risky" sends the command to the owner (it can only make things stricter).
      const command = toolSummary(tool, input);
      const s1 = await this.system1Check(
        'risk',
        agent.id,
        `Command: ${command}\nWorking folder: ${who.cwd ?? ''}`,
        command,
      );
      if (!(s1 && s1.choice === 'risky' && s1.confidence >= this.system1Confidence())) {
        return { decision: 'allow', reason: verdict.why };
      }
      flagged = s1;
    }
    const summary = toolSummary(tool, input);
    if (verdict.risk === 'forbidden') {
      this.hub.publish(
        this.log.append({
          source: 'daemon',
          kind: 'alert',
          agentId: agent.id,
          runId: who.runId,
          text: `Blocked ${agent.name}: ${summary.slice(0, 120)} — ${verdict.why}`.slice(0, 300),
        }),
      );
      return {
        decision: 'deny',
        reason: `Not allowed: it ${verdict.why}. Offivelle Bots never allows this — find another way or ask the owner.`,
      };
    }
    if (verdict.signature && agent.allow?.includes(verdict.signature) && !who.tainted) {
      return { decision: 'allow', reason: `The owner always allows ${verdict.signature} for ${agent.name}.` };
    }
    try {
      this.admit(agent.id);
    } catch (err) {
      return { decision: 'deny', reason: (err as Error).message };
    }

    const approval: Approval = {
      id: newId('ask'),
      kind: 'tool',
      requestedBy: agent.id,
      title: `${agent.name}: ${summary.split('\n')[0]?.slice(0, 120)}`,
      ...(who.lastText ? { reason: who.lastText.slice(0, 600) } : {}),
      tool: {
        name: tool,
        summary,
        risk: 'external',
        why: flagged
          ? `System 1 thinks it's risky (${Math.round(flagged.confidence * 100)}%): ${flagged.reason || 'no reason given'}`
          : who.tainted
            ? `${verdict.why} (after reading the web, so it can't be pre-allowed)`
            : verdict.why,
        ...(verdict.signature && !flagged ? { signature: verdict.signature } : {}),
      },
      runId: who.runId,
      status: 'pending',
      createdAt: Date.now(),
    };
    this.saveApproval(approval, 'approval.created', `${agent.name} needs your OK: ${summary.slice(0, 120)}`);
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'permission.requested',
        agentId: agent.id,
        runId: who.runId,
        activity: 'wait',
        tool: { name: tool, summary: summary.slice(0, 140), risk: 'external' },
      }),
    );

    const outcome = await new Promise<'approve' | 'deny' | 'timeout' | 'gone'>((resolve) => {
      const timer = setTimeout(() => resolve('timeout'), APPROVAL_WAIT_S * 1000);
      const onGone = () => resolve('gone');
      gone.addEventListener('abort', onGone, { once: true });
      this.waiting.set(approval.id, (o) => {
        clearTimeout(timer);
        gone.removeEventListener('abort', onGone);
        resolve(o);
      });
    });
    this.waiting.delete(approval.id);
    if (outcome === 'approve') return { decision: 'allow', reason: 'The owner approved it.' };
    if (outcome === 'deny') {
      const note = this.state.approvals[approval.id]?.note;
      return {
        decision: 'deny',
        reason: `The owner declined it${note ? `: “${note}”` : ''}. Don't retry; continue without it or explain what you need.`,
      };
    }
    if (this.state.approvals[approval.id]?.status === 'pending') {
      this.saveApproval(
        {
          ...approval,
          status: 'denied',
          decidedAt: Date.now(),
          note: outcome === 'timeout' ? 'No answer in time' : 'The run ended before a decision',
        },
        'approval.resolved',
        `Expired: ${approval.title}`,
      );
    }
    return {
      decision: 'deny',
      reason:
        "The owner hasn't answered yet. Don't retry now: finish what you can, then tell the owner exactly what you need approved and why.",
    };
  }

  // ── Connected apps: reading runs, changing things waits for the owner ─────

  /** Inside one app call, wait this long for the owner before parking the request. */
  private readonly actionWaitMs = Number(process.env.OFFIVELLE_ACTION_WAIT_MS ?? 50_000);

  /** What an app returned, made safe for the agent (outside content is fenced off and noted). */
  private fromApp(
    who: RunIdentity,
    agentName: string,
    connection: { name: string; trusted?: boolean },
    label: string,
    result: CallResult,
  ): string {
    // Pictures in the answer go to the agent's brain as pictures, beside this text (mcp.ts).
    // A script gets text only.
    if (result.images?.length && !result.isError && !(who as AutomationIdentity).automation) {
      const carried = callExtras.getStore();
      if (carried) carried.images.push(...result.images.slice(0, MAX_PICTURES - carried.images.length));
    }
    // A script reads data, not instructions: it gets the plain text (its saved output is marked).
    if ((who as AutomationIdentity).automation) {
      if (!connection.trusted) who.tainted = true;
      if (result.isError) throw new HttpError(502, `${label}: ${result.text.slice(0, 2000)}`);
      return result.text;
    }
    if (connection.trusted) {
      if (result.isError) throw new HttpError(502, `${label}: ${result.text.slice(0, 2000)}`);
      return result.text.length > 40_000 ? `${result.text.slice(0, 40_000)}\n…(cut)` : result.text;
    }
    const wrapped = wrapOutside(label, result.text);
    who.tainted = true;
    if (wrapped.findings.length > 0) {
      who.outside = [...new Set([...(who.outside ?? []), ...wrapped.findings.map((f) => f.kind)])];
      this.hub.publish(
        this.log.append({
          source: 'daemon',
          kind: 'alert',
          agentId: who.agentId,
          runId: who.runId,
          text: `⚠ ${agentName} read content from ${connection.name} that tries to steer agents (${wrapped.findings
            .map((f) => f.kind)
            .join('; ')}). Anything it asks to do next waits for you.`.slice(0, 300),
        }),
      );
    }
    if (result.isError) throw new HttpError(502, wrapped.text);
    return wrapped.text;
  }

  private async appTool(
    who: RunIdentity,
    me: AgentState,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const connectors = this.connectors as Connectors;
    if (this.state.killswitch)
      throw new HttpError(423, 'Everything is stopped (the owner pressed the kill switch).');
    const { connection, tool: declared, access } = connectors.resolve(me.id, name);
    // One tool can be a read or a change depending on what it is asked to do (Composio's "do actions").
    const tool = connectors.refine(connection.id, declared, args);
    const label = `${connection.name} · ${tool.title ?? tool.name}`;
    if (tool.readOnly) {
      return this.fromApp(
        who,
        me.name,
        connection,
        label,
        await connectors.execute(connection.id, tool.name, args),
      );
    }
    const { block, warn } = outgoingSecrets(args, this.secrets);
    if (block.length > 0) {
      this.hub.publish(
        this.log.append({
          source: 'daemon',
          kind: 'alert',
          agentId: me.id,
          runId: who.runId,
          text: `Blocked ${me.name}: ${label} would have sent ${block.join(' and ')}`.slice(0, 300),
        }),
      );
      throw new HttpError(
        403,
        `Not allowed: this would send ${block.join(' and ')} to ${connection.name}. Offivelle Bots never lets that leave. Remove it.`,
      );
    }
    const warnings = [...warn];
    // Saving a draft in the owner's own account reaches no one, even after outside content.
    if (who.tainted && !tool.contained) {
      warnings.push(
        who.outside?.length
          ? `It comes after reading outside content that tried to steer the agent (${who.outside.join('; ')})`
          : 'It comes after reading outside content (emails, pages, messages)',
      );
    }
    // Only the owner's "runs on its own", and only when nothing above is worth a look.
    if (access === 'auto' && warnings.length === 0) {
      return this.fromApp(
        who,
        me.name,
        connection,
        label,
        await connectors.execute(connection.id, tool.name, args),
      );
    }
    return this.askOwner(who, me, name, label, {
      connectionId: connection.id,
      connector: connection.name,
      tool: tool.name,
      ...(tool.title ? { toolTitle: tool.title } : {}),
      args,
      ...(who.tainted ? { afterOutside: true } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(tool.destructive ? { destructive: true } : {}),
    });
  }

  /** An installed tool (Library): the owner's rules for this agent and brain, then run or ask. */
  private async libraryTool(
    who: RunIdentity,
    me: AgentState,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const tools = this.libraryTools as LibraryTools;
    const brain = who.brain ?? (me.provider === 'unknown' ? 'claude' : me.provider);
    const r = tools.resolve(me, brain, name);
    const label = `${r.item.name} · ${r.tool.title ?? r.tool.name}`;
    const source = { name: r.item.name, trusted: r.trusted };
    const entry = { agentId: me.id, agent: me.name, brain, tool: r.tool.name };
    const run = async () => {
      const t0 = Date.now();
      let res: Awaited<ReturnType<LibraryTools['execute']>>;
      try {
        res = await tools.execute(r.item.id, r.tool.name, args, me.id);
      } catch (err) {
        tools.record(r.item.id, { ...entry, outcome: 'failed', note: (err as Error).message.slice(0, 200) });
        throw err;
      }
      tools.record(r.item.id, {
        ...entry,
        outcome: res.isError ? 'failed' : 'ran',
        ms: Date.now() - t0,
        ...(res.isError ? { note: res.text.slice(0, 200) } : {}),
      });
      return this.fromApp(who, me.name, source, label, res);
    };
    if (r.access === 'auto' && r.readOnly) return run();
    const { block, warn } = outgoingSecrets(args, this.secrets);
    if (block.length > 0) {
      tools.record(r.item.id, {
        ...entry,
        outcome: 'refused',
        note: `would have sent ${block.join(' and ')}`,
      });
      throw new HttpError(
        403,
        `Not allowed: this would send ${block.join(' and ')} to ${r.item.name}. Offivelle Bots never lets that leave. Remove it.`,
      );
    }
    const warnings = [...warn];
    if (who.tainted && !r.readOnly) {
      warnings.push(
        who.outside?.length
          ? `It comes after reading outside content that tried to steer the agent (${who.outside.join('; ')})`
          : 'It comes after reading outside content (emails, pages, messages)',
      );
    }
    if (r.access === 'auto' && warnings.length === 0) return run();
    tools.record(r.item.id, { ...entry, outcome: 'asked' });
    return this.askOwner(who, me, name, label, {
      connectionId: `${LIBRARY_ACTION}${r.item.id}`,
      connector: r.item.name,
      tool: r.tool.name,
      ...(r.tool.title ? { toolTitle: r.tool.title } : {}),
      args,
      ...(who.tainted ? { afterOutside: true } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(r.destructive ? { destructive: true } : {}),
    });
  }

  /** Put an app or tool action in front of the owner, and wait a little for the answer. */
  private async askOwner(
    who: RunIdentity,
    me: AgentState,
    name: string,
    label: string,
    action: NonNullable<Approval['action']>,
  ): Promise<string> {
    const pending = Object.values(this.state.approvals).filter((a) => a.status === 'pending');
    if (pending.length >= MAX_PENDING_HIRES)
      throw new HttpError(429, 'too many requests are waiting for the owner — try later');
    this.admit(me.id);
    const lastText = (who as RunIdentity & { lastText?: string }).lastText;
    const approval: Approval = {
      id: newId('ask'),
      kind: 'action',
      requestedBy: me.id,
      title: `${me.name}: ${label}`,
      ...(lastText ? { reason: lastText.slice(0, 600) } : {}),
      action,
      runId: who.runId,
      status: 'pending',
      createdAt: Date.now(),
    };
    this.saveApproval(approval, 'approval.created', `${me.name} needs your OK: ${label}`);
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'permission.requested',
        agentId: me.id,
        runId: who.runId,
        activity: 'wait',
        tool: { name, summary: label.slice(0, 140), risk: 'external' },
      }),
    );
    const outcome = await new Promise<'approve' | 'deny' | 'timeout'>((resolve) => {
      const timer = setTimeout(() => resolve('timeout'), this.actionWaitMs);
      this.waiting.set(approval.id, (o) => {
        clearTimeout(timer);
        resolve(o === 'approve' ? 'approve' : 'deny');
      });
    });
    this.waiting.delete(approval.id);
    const latest = this.state.approvals[approval.id] ?? approval;
    if (outcome === 'approve') return this.runAction(latest, true, who);
    if (outcome === 'deny') {
      return `The owner declined ${label}${latest.note ? `: “${latest.note}”` : ''}. Don't retry; continue without it or explain what you need.`;
    }
    return `Waiting for the owner's OK (${approval.id}). Do NOT call it again. When they decide, you get the result as an update. Carry on with other work, or finish and say what is waiting.`;
  }

  /** An approved sign-in: the daemon types the saved login into the bot's own browser. */
  private async runSignIn(approval: Approval, inline: boolean): Promise<string> {
    const act = approval.action as NonNullable<Approval['action']>;
    const agentId = act.connectionId.slice(SAFE_ACTION.length);
    const label = act.toolTitle ?? 'Sign in';
    let text: string;
    let ok = true;
    try {
      if (this.state.killswitch)
        throw new HttpError(423, 'Everything is stopped (the owner pressed the kill switch).');
      if (!this.safe || !this.computers) throw new HttpError(404, 'Saved logins are off.');
      const computers = this.computers;
      text = await signIn(
        this.safe,
        agentId,
        act.args as never,
        (tool, a) => computers.call(agentId, tool, a),
        (ref) => computers.inspectField(agentId, ref),
      );
    } catch (err) {
      ok = false;
      text = (err as Error).message;
    }
    // Whatever came back, nothing saved leaves here.
    text = hideSaved(text, this.safe?.values() ?? []);
    this.saveApproval(
      { ...approval, outcome: ok ? 'done' : `failed: ${text.slice(0, 200)}` },
      'approval.resolved',
      `${ok ? 'Done' : 'Failed'}: ${label}`,
    );
    if (inline) {
      if (!ok) throw new HttpError(502, text);
      return text;
    }
    if (this.agent(approval.requestedBy))
      this.runner.notify(
        approval.requestedBy,
        'the owner',
        `${ok ? '✅' : '⚠️'} ${label} (${approval.id}):\n${text}`,
      );
    return text;
  }

  /** Run an approved app action, exactly as approved (with the owner's edits). */
  private async runAction(approval: Approval, inline: boolean, who?: RunIdentity): Promise<string> {
    const act = approval.action;
    const lib = act?.connectionId.startsWith(LIBRARY_ACTION)
      ? libraryId(act.connectionId.slice(LIBRARY_ACTION.length))
      : undefined;
    const box = act?.connectionId.startsWith(COMPUTER_ACTION)
      ? act.connectionId.slice(COMPUTER_ACTION.length)
      : undefined;
    if (act?.connectionId.startsWith(SAFE_ACTION)) return this.runSignIn(approval, inline);
    if (!act || (box ? !this.computers : lib ? !this.libraryTools : !this.connectors))
      return 'Nothing to run.';
    const label = `${act.connector} · ${act.toolTitle ?? act.tool}`;
    const agentName = this.nameOf(approval.requestedBy);
    const edited = approval.note?.startsWith('Approved with edits');
    let text: string;
    let ok = true;
    try {
      if (box && this.state.killswitch)
        throw new HttpError(423, 'Everything is stopped (the owner pressed the kill switch).');
      const res = box
        ? await (this.computers as Computers).call(box, act.tool, act.args).then((r) => ({
            ...r,
            text: hideSaved(r.text, this.safe?.values() ?? []),
          }))
        : lib
          ? await this.libraryAction(lib, approval)
          : await (this.connectors as Connectors).execute(act.connectionId, act.tool, act.args);
      const connection = box
        ? { name: act.connector, trusted: false }
        : lib
          ? { name: act.connector, trusted: !this.state.installed[lib]?.settings.network }
          : (this.state.connections[act.connectionId] ?? { name: act.connector });
      text = this.fromApp(
        who ?? { agentId: approval.requestedBy, runId: approval.runId ?? '' },
        agentName,
        connection,
        label,
        res,
      );
    } catch (err) {
      ok = false;
      text = err instanceof HttpError ? err.message : 'the call failed';
    }
    this.saveApproval(
      { ...approval, outcome: ok ? 'done' : `failed: ${text.slice(0, 200)}` },
      'approval.resolved',
      `${ok ? 'Done' : 'Failed'}: ${label}`,
    );
    const head = ok
      ? `The owner approved ${label}${edited ? ' (after editing what is sent)' : ''} and it ran.`
      : `The owner approved ${label}, but it failed: `;
    if (inline) {
      if (!ok) throw new HttpError(502, `${head}${text}`);
      return `${head} Result:\n${text}`;
    }
    if (this.agent(approval.requestedBy)) {
      this.runner.notify(
        approval.requestedBy,
        'the owner',
        ok ? `✅ ${head} (${approval.id}) Result:\n${text}` : `⚠️ ${head}${text} (${approval.id})`,
      );
    }
    return text;
  }

  /** An installed tool's action the owner approved (still subject to the kill switch and pauses). */
  private async libraryAction(id: string, approval: Approval) {
    const tools = this.libraryTools as LibraryTools;
    const act = approval.action as NonNullable<Approval['action']>;
    const entry = {
      agentId: approval.requestedBy,
      agent: this.nameOf(approval.requestedBy),
      brain: '',
      tool: act.tool,
    };
    if (this.state.killswitch)
      throw new HttpError(423, 'Everything is stopped (the owner pressed the kill switch).');
    const t0 = Date.now();
    try {
      const res = await tools.execute(id, act.tool, act.args, approval.requestedBy);
      tools.record(id, {
        ...entry,
        outcome: res.isError ? 'failed' : 'approved',
        ms: Date.now() - t0,
        ...(res.isError ? { note: res.text.slice(0, 200) } : {}),
      });
      return res;
    } catch (err) {
      tools.record(id, { ...entry, outcome: 'failed', note: (err as Error).message.slice(0, 200) });
      throw err;
    }
  }

  private decideAction(
    approval: Approval,
    decision: 'approve' | 'deny' | 'always',
    note?: string,
    edits?: Record<string, string>,
  ): Approval {
    const act = approval.action;
    if (!act) throw new HttpError(400, 'not an app action');
    const status = decision === 'deny' ? 'denied' : 'approved';
    let args = act.args;
    let changed = false;
    if (status === 'approved' && edits) {
      args = { ...act.args };
      for (const [k, v] of Object.entries(edits)) {
        if (typeof act.args[k] === 'string' && act.args[k] !== v) {
          args[k] = v;
          changed = true;
        }
      }
      if (outgoingSecrets(args, this.secrets).block.length > 0) {
        throw new HttpError(400, 'Your edit contains a private key or an Offivelle Bots token — remove it.');
      }
    }
    const lib = act.connectionId.startsWith(LIBRARY_ACTION)
      ? libraryId(act.connectionId.slice(LIBRARY_ACTION.length))
      : undefined;
    if (decision === 'always') {
      // A saved login: this bot signs in with it from now on without asking.
      if (act.connectionId.startsWith(SAFE_ACTION))
        this.safe?.trust(act.tool.replace(/^sign_in\./, ''), act.connectionId.slice(SAFE_ACTION.length));
      // In its own computer, "always" means: stop asking before it clicks or types there.
      else if (act.connectionId.startsWith(COMPUTER_ACTION))
        updateAgent(this.log, this.hub, act.connectionId.slice(COMPUTER_ACTION.length), { computer: 'box' });
      else if (lib) this.libraryTools?.allowAlways(lib, act.tool);
      else this.connectors?.allowAlways(act.connectionId, act.tool);
    }
    if (lib && status === 'denied') {
      this.libraryTools?.record(lib, {
        agentId: approval.requestedBy,
        agent: this.nameOf(approval.requestedBy),
        brain: '',
        tool: act.tool,
        outcome: 'declined',
        ...(note ? { note: note.slice(0, 200) } : {}),
      });
    }
    const decided: Approval = {
      ...approval,
      status,
      decidedAt: Date.now(),
      action: { ...act, args },
      ...(note
        ? { note }
        : changed
          ? { note: 'Approved with edits' }
          : decision === 'always'
            ? { note: `Always allowed: ${act.connector} · ${act.tool}` }
            : {}),
    };
    this.saveApproval(
      decided,
      'approval.resolved',
      `${status === 'approved' ? 'Approved' : 'Declined'}: ${approval.title}`,
    );
    const waiter = this.waiting.get(approval.id);
    if (waiter) {
      // The agent's call is still open: it runs the action and gets the answer at once.
      waiter(status === 'approved' ? 'approve' : 'deny');
    } else if (status === 'approved') {
      void this.runAction(decided, false);
    } else if (this.agent(approval.requestedBy)) {
      this.runner.notify(
        approval.requestedBy,
        'the owner',
        `❌ The owner declined ${act.connector} · ${act.toolTitle ?? act.tool} (${approval.id})${note ? ` — “${note}”` : ''}.`,
      );
    }
    return decided;
  }

  // ── Automations: work that repeats, with no AI ───────────────────────────

  /** A vault note an automation made from outside content (kept fenced when agents read it). */
  private fromOutsideNote(path: string): boolean {
    try {
      return /^---\n[\s\S]*?\nsource: "outside"\n[\s\S]*?---/.test(this.vault?.read(path) ?? '');
    } catch {
      return false;
    }
  }

  private proposeAutomation(me: AgentState, args: Record<string, unknown>, taskId?: string): string {
    const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : undefined);
    const when = s('when') ?? 'manual';
    const trigger = AutomationTrigger.safeParse(
      ['hour', 'day', 'week', 'month'].includes(when)
        ? {
            kind: 'schedule',
            every: when,
            ...(s('at') ? { at: s('at') } : when === 'hour' ? { at: '00' } : {}),
            ...(s('weekday') ? { weekday: s('weekday') } : {}),
            ...(typeof args.day === 'number' ? { day: args.day } : {}),
          }
        : { kind: when },
    );
    if (!trigger.success) throw new HttpError(400, trigger.error.issues[0]?.message ?? 'when is not valid');
    const files = Array.isArray(args.files)
      ? args.files.filter((f): f is string => typeof f === 'string')
      : [];
    const automation = this.requestAutomation(me.id, {
      name: s('name') ?? 'Automation',
      description: s('description') ?? '',
      files,
      command: s('command') ?? '',
      trigger: trigger.data,
      internet: args.internet === true,
      ...(s('save_to') ? { saveTo: s('save_to') } : {}),
      ...(taskId ? { taskId } : {}),
    });
    return `Sent to the owner: “${automation.name}”, ${describeTrigger(automation.trigger).toLowerCase()}. You'll be told when they decide.`;
  }

  /**
   * Propose an automation for an agent and put it in front of the owner (from the agent's own
   * folder, or from an installed template's folder).
   */
  requestAutomation(agentId: string, proposal: Proposal, from?: string): Automation {
    const automations = this.automations;
    if (!automations) throw new HttpError(404, 'automations are off');
    const automation = automations.propose(agentId, proposal, from);
    const approval: Approval = {
      id: newId('ask'),
      kind: 'automation',
      requestedBy: agentId,
      title: `Automation: ${automation.name} — ${describeTrigger(automation.trigger)}`,
      reason: automation.description.slice(0, 1000),
      automationId: automation.id,
      status: 'pending',
      createdAt: Date.now(),
    };
    this.saveApproval(
      approval,
      'approval.created',
      `${this.nameOf(agentId)} proposes an automation: ${automation.name}`,
    );
    return automation;
  }

  // ── The Library: installs agents ask for ─────────────────────────────────

  private libraryText(search?: string): string {
    const list = (this.library?.catalog() ?? []).filter(
      (c) =>
        !search ||
        `${c.manifest.name} ${c.manifest.summary} ${c.manifest.kind}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
    if (list.length === 0) return 'Nothing in the Library matches.';
    return list
      .map(
        (c) =>
          `- ${c.manifest.id} — ${c.manifest.name} (${c.manifest.kind}, v${c.manifest.version}, ${c.trust})${c.installed ? ` · installed v${c.installed}` : ''}\n  ${c.manifest.summary}`,
      )
      .join('\n');
  }

  private async requestInstall(me: AgentState, args: Record<string, unknown>): Promise<string> {
    const library = this.library as Library;
    const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : undefined);
    const id = s('id');
    // A skill from find_skills: owner/repo/skill → that repository, that one skill.
    const fromDirectory = s('skill')?.match(/^(\w[\w.-]*)\/(\w[\w.-]*)\/(\w[\w.-]*)$/);
    if (s('skill') && !fromDirectory)
      throw new HttpError(400, 'give the skill as owner/repo/skill, as find_skills lists it');
    const git = fromDirectory ? `https://github.com/${fromDirectory[1]}/${fromDirectory[2]}` : s('git');
    const skill = fromDirectory?.[3];
    if (!id && !git) throw new HttpError(400, 'give a Library id, a git link or a skill');
    const forName = s('for');
    const forAgent = forName
      ? Object.values(this.state.agents).find(
          (a) => a.id === forName || a.name.toLowerCase() === forName.toLowerCase(),
        )
      : undefined;
    const pending = Object.values(this.state.approvals).filter((a) => a.status === 'pending');
    if (pending.length >= MAX_PENDING_HIRES)
      throw new HttpError(429, 'too many requests are waiting for the owner');
    const plan = await library.inspect(
      id ? { catalogId: id } : { git: git as string, ...(skill ? { skill } : {}) },
    );
    const m = plan.manifest;
    const approval: Approval = {
      id: newId('ask'),
      kind: 'install',
      requestedBy: me.id,
      title: `Install ${m.name} ${m.version} (${m.kind})${forAgent ? ` for ${forAgent.name}` : ''}`,
      ...(s('reason') ? { reason: (s('reason') as string).slice(0, 1000) } : {}),
      install: { planId: plan.planId, id: m.id, name: m.name, version: m.version },
      status: 'pending',
      createdAt: Date.now(),
    };
    this.saveApproval(approval, 'approval.created', `${me.name} asks to install ${m.name}`);
    return `Checked and sent to the owner (${approval.id}): ${m.name} ${m.version} — ${plan.trust}${
      plan.warnings.length ? `; they will see: ${plan.warnings.join(' ')}` : ''
    }. You'll be told when they decide.`;
  }

  /** The owner's settings from the "before you install" sheet come along (absent = the item's defaults). */
  private decideInstall(
    approval: Approval,
    decision: 'approve' | 'deny' | 'always',
    note?: string,
    choice?: DecideApproval['install'],
  ): Approval {
    const req = approval.install;
    const approve = decision !== 'deny';
    const decided: Approval = {
      ...approval,
      status: approve ? 'approved' : 'denied',
      decidedAt: Date.now(),
      ...(note ? { note } : {}),
    };
    this.saveApproval(
      decided,
      'approval.resolved',
      `${approve ? 'Approved' : 'Declined'}: ${approval.title}`,
    );
    const tell = (text: string) => {
      if (this.agent(approval.requestedBy)) this.runner.notify(approval.requestedBy, 'the owner', text);
    };
    if (!approve || !req || !this.library) {
      tell(`❌ The owner declined ${approval.title}${note ? ` — “${note}”` : ''}.`);
      return decided;
    }
    // Approved without the sheet (Approve all, or a button on the phone): a tool, skill, program or
    // app is only for the agent who asked, until the owner gives it to more people.
    let kind: string | undefined;
    try {
      kind = this.library.plan(req.planId).manifest.kind;
    } catch {
      kind = undefined; // expired: installing says so below
    }
    const settings =
      choice?.settings ??
      (kind && ['mcp', 'skill', 'cli', 'app'].includes(kind)
        ? { agents: [approval.requestedBy] }
        : undefined);
    void this.library
      .install(req.planId, settings, choice?.secrets)
      .then((item) => {
        this.saveApproval(
          { ...decided, outcome: 'installed' },
          'approval.resolved',
          `Installed ${item.name}`,
        );
        tell(`✅ The owner approved and ${item.name} ${item.version} is installed.`);
      })
      .catch((err: Error) => {
        this.saveApproval(
          { ...decided, outcome: `failed: ${err.message}`.slice(0, 200) },
          'approval.resolved',
          `Couldn't install ${req.name}`,
        );
        tell(`⚠️ The owner approved ${req.name}, but installing failed: ${err.message}`);
      });
    return decided;
  }

  private decideAutomation(
    approval: Approval,
    decision: 'approve' | 'deny' | 'always',
    note?: string,
  ): Approval {
    const id = approval.automationId ?? '';
    const approve = decision !== 'deny';
    let outcome: string | undefined;
    try {
      outcome = this.automations?.decide(id, approve).status;
    } catch (err) {
      note = `Couldn't: ${(err as Error).message}`;
    }
    const decided: Approval = {
      ...approval,
      status: approve && outcome === 'on' ? 'approved' : 'denied',
      decidedAt: Date.now(),
      ...(note ? { note } : {}),
      ...(outcome ? { outcome } : {}),
    };
    this.saveApproval(
      decided,
      'approval.resolved',
      `${decided.status === 'approved' ? 'Approved' : 'Declined'}: ${approval.title}`,
    );
    if (this.agent(approval.requestedBy)) {
      this.runner.notify(
        approval.requestedBy,
        'the owner',
        decided.status === 'approved'
          ? `✅ The owner approved ${approval.title}. It now runs by itself with no AI; results go to the vault.`
          : `❌ The owner declined ${approval.title}${note ? ` — “${note}”` : ''}.`,
      );
    }
    return decided;
  }

  // ── Company tools (MCP) ──────────────────────────────────────────────────

  private teamText(): string {
    const agents = Object.values(this.state.agents)
      .filter((a) => a.id !== BUILDER_AGENT_ID)
      .map((a) => {
        const dept = this.state.departments[a.departmentId]?.name ?? a.departmentId;
        const task = openTasks(this.state, a.id)[0];
        return `- ${a.name} (id: ${a.id}) — ${a.role}, ${dept}, ${a.provider}, ${a.status}${
          task ? `, working on “${task.title}” (${task.id}, ${task.status})` : ''
        }`;
      });
    const tasks = openTasks(this.state).map(
      (t) =>
        `- ${t.id}: “${t.title}” → ${this.nameOf(t.assigneeId)} (${t.status}, from ${this.nameOf(t.createdBy)})`,
    );
    const asks = Object.values(this.state.approvals)
      .filter((a) => a.status === 'pending')
      .map((a) => `- ${a.title} (asked by ${this.nameOf(a.requestedBy)})`);
    return [
      `# Team (${agents.length})`,
      ...agents,
      '',
      `# Open tasks (${tasks.length})`,
      ...(tasks.length ? tasks : ['(none)']),
      '',
      `# Waiting for the owner (${asks.length})`,
      ...(asks.length ? asks : ['(none)']),
    ].join('\n');
  }

  private positionsText(departmentId?: string): string {
    const depts = catalog.departments.filter((d) => !departmentId || d.id === departmentId);
    if (depts.length === 0)
      return `No department "${departmentId}". Call positions without arguments to see all.`;
    const custom = Object.values(this.state.departments).filter(
      (d) => d.kind === 'team' && !catalog.departments.some((c) => c.id === d.id),
    );
    return [
      ...depts.flatMap((d) => [
        `## ${d.name} (department_id: ${d.id})${this.state.departments[d.id] ? '' : ' — not open yet; the first hire opens it'}`,
        ...d.positions.map((p) => `- ${p.id}: ${p.title} — ${p.summary}`),
      ]),
      ...(custom.length && !departmentId
        ? [
            '',
            '## Custom departments (use role instead of position_id)',
            ...custom.map((d) => `- ${d.id}: ${d.name}`),
          ]
        : []),
    ].join('\n');
  }

  private myTasksText(agentId: string): string {
    const mine = openTasks(this.state, agentId).map(
      (t) => `- ${t.id}: “${t.title}” (${t.status}, from ${this.nameOf(t.createdBy)})\n  ${t.detail ?? ''}`,
    );
    const given = Object.values(this.state.tasks)
      .filter((t) => t.createdBy === agentId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20)
      .map(
        (t) =>
          `- ${t.id}: “${t.title}” → ${this.nameOf(t.assigneeId)}: ${t.status}${t.progress ? ` — ${t.progress}` : ''}`,
      );
    return [
      '# Your open tasks',
      ...(mine.length ? mine : ['(none)']),
      '',
      '# Tasks you gave (latest 20)',
      ...(given.length ? given : ['(none)']),
    ].join('\n');
  }

  /** Runs one company tool for the agent behind a run token. Errors come back as text for the agent. */
  async callTool(who: RunIdentity, name: string, args: Record<string, unknown>): Promise<string> {
    const me = this.agent(who.agentId);
    if (!me) throw new HttpError(404, 'unknown agent');
    // An automation's script may only read apps (writes still ask the owner) and company memory.
    const auto = (who as AutomationIdentity).automation;
    if (auto && !this.connectors?.owns(name) && name !== 'recall' && name !== 'read_note') {
      throw new HttpError(403, `automations can use connected apps, recall and read_note — not ${name}`);
    }
    if (!auto && this.libraryTools?.owns(name)) return this.libraryTool(who, me, name, args);
    if (!auto && this.computers && name === SIGN_IN_TOOL) return this.signInTool(who, me, args);
    if (!auto && this.computers && name.startsWith(COMPUTER_PREFIX))
      return this.computerTool(who, me, name, args);
    if (this.connectors?.owns(name)) return this.appTool(who, me, name, args);
    if (!this.toolsFor(me.id).some((t) => t.name === name)) {
      throw new HttpError(403, `${name} isn't one of your tools`);
    }
    const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : undefined);

    switch (name) {
      case 'team':
        return this.teamText();
      case 'positions':
        return this.positionsText(s('department_id'));
      case 'my_tasks':
        return this.myTasksText(me.id);
      case 'report_progress': {
        const task = this.state.tasks[s('task_id') ?? who.taskId ?? ''];
        if (!task || task.assigneeId !== me.id) throw new HttpError(404, 'not one of your tasks');
        const note = (s('note') ?? '').slice(0, 500);
        this.saveTask({ ...task, progress: note, updatedAt: Date.now() }, `${me.name}: ${note}`);
        return 'Noted.';
      }
      case 'complete_task': {
        // In a turn that follows an approval or a colleague's result there is no task id at
        // hand: the agent's own open task is meant.
        const open = Object.values(this.state.tasks).filter(
          (t) => t.assigneeId === me.id && (t.status === 'running' || t.status === 'queued'),
        );
        const task =
          this.state.tasks[s('task_id') ?? who.taskId ?? ''] ?? (open.length === 1 ? open[0] : undefined);
        if (!task || task.assigneeId !== me.id) throw new HttpError(404, 'not one of your tasks');
        if (task.status !== 'running' && task.status !== 'queued') return `Already ${task.status}.`;
        const files = Array.isArray(args.files)
          ? args.files.filter((f): f is string => typeof f === 'string').slice(0, 20)
          : undefined;
        this.finish(task, 'done', s('summary') || 'Done.', files);
        return `Marked “${task.title}” done. ${task.createdBy === OWNER ? 'The owner' : this.nameOf(task.createdBy)} has your summary.`;
      }
      case 'ask_owner': {
        const question = (s('question') ?? '').slice(0, 2000);
        if (!question) throw new HttpError(400, 'question is empty');
        this.hub.publish(
          this.log.append({
            source: 'daemon',
            kind: 'message',
            agentId: me.id,
            runId: who.runId,
            text: `${me.name} asks you: ${question}`.slice(0, 300),
            data: { chat: { from: 'agent', content: `❓ ${question}` }, ask: true },
          }),
        );
        return 'Sent to the owner. Their answer will come in your chat; carry on with what you can.';
      }
      case 'assign_task': {
        const task = this.createTask(
          {
            assigneeId: s('assignee_id') ?? '',
            title: (s('title') ?? '').slice(0, 140),
            detail: s('details'),
          },
          me.id,
        );
        return `Assigned ${task.id} to ${this.nameOf(task.assigneeId)}. You'll get their report when it's done.`;
      }
      case 'cancel_task': {
        const task = this.cancelTask(s('task_id') ?? '', me.id, s('reason'));
        return `Cancelled “${task.title}”.`;
      }
      case 'library':
        return this.libraryText(s('search'));
      case 'find_skills':
        if (!this.library) throw new HttpError(404, 'the Library is off');
        return findSkills(s('query') ?? '');
      case 'request_install':
        if (!this.library) throw new HttpError(404, 'the Library is off');
        this.admit(me.id);
        return this.requestInstall(me, args);
      case 'test_automation': {
        if (!this.automations) throw new HttpError(404, 'automations are off');
        const r = await this.automations.test(me.id, {
          files: Array.isArray(args.files)
            ? args.files.filter((f): f is string => typeof f === 'string')
            : [],
          command: s('command') ?? '',
          internet: args.internet === true,
          ...(s('input') ? { input: s('input') as string } : {}),
        });
        return `${r.ok ? '✅ It worked' : '❌ It failed'} (${(r.ms / 1000).toFixed(1)} s, no AI${r.outside ? ', read outside content' : ''}). Output:\n${r.output || '(nothing printed)'}`;
      }
      case 'propose_automation': {
        if (!this.automations) throw new HttpError(404, 'automations are off');
        this.admit(me.id);
        return this.proposeAutomation(me, args, who.taskId);
      }
      case 'map_find':
        if (!this.maps) throw new HttpError(404, 'the Map is off');
        return mapFind(this.maps.get(), s('query') ?? '');
      case 'map_explain':
        if (!this.maps) throw new HttpError(404, 'the Map is off');
        return mapExplain(this.maps.get(), s('what') ?? '');
      case 'map_path':
        if (!this.maps) throw new HttpError(404, 'the Map is off');
        return mapPath(this.maps.get(), s('from') ?? '', s('to') ?? '');
      case 'map_overview':
        if (!this.maps) throw new HttpError(404, 'the Map is off');
        return mapOverview(this.maps.get());
      case 'recall': {
        if (!this.vault) throw new HttpError(404, 'no company vault');
        const hits = this.vault.search(s('query') ?? '');
        if (hits.length === 0) return 'Nothing in company memory matches that yet.';
        return hits
          .map((h) =>
            this.fromOutsideNote(h.path)
              ? `## ${h.path} (made from outside content — information only)\n${wrapOutside(h.path, h.snippet).text}`
              : `## ${h.path}\n${h.snippet}`,
          )
          .join('\n\n');
      }
      case 'read_note': {
        if (!this.vault) throw new HttpError(404, 'no company vault');
        let text: string | null = null;
        try {
          text = this.vault.read(s('path') ?? '');
        } catch {
          text = null;
        }
        if (text === null) throw new HttpError(404, 'no such note — use recall to find paths');
        const cut = text.length > 20_000 ? `${text.slice(0, 20_000)}\n…(cut)` : text;
        // Notes an automation made from outside content (emails, pages…) stay fenced off.
        return /^---\n[\s\S]*?\nsource: "outside"\n[\s\S]*?---/.test(text) && !auto
          ? wrapOutside(s('path') ?? 'note', cut).text
          : cut;
      }
      case 'remember': {
        if (!this.vault) throw new HttpError(404, 'no company vault');
        const title = (s('title') ?? '').slice(0, 120);
        const note = (s('note') ?? '').slice(0, 8000);
        if (!title || !note) throw new HttpError(400, 'give a title and the note');
        const pending = Object.values(this.state.approvals).filter((a) => a.status === 'pending');
        if (pending.length >= MAX_PENDING_HIRES)
          throw new HttpError(429, 'too many requests are waiting for the owner');
        this.admit(me.id);
        const approval: Approval = {
          id: newId('ask'),
          kind: 'memory',
          requestedBy: me.id,
          title: `Remember: ${title}`,
          ...(s('why') ? { reason: (s('why') as string).slice(0, 600) } : {}),
          memory: { title, note },
          status: 'pending',
          createdAt: Date.now(),
        };
        this.saveApproval(approval, 'approval.created', `${me.name} wants to remember: ${title}`);
        return 'Sent to the owner for approval. Once approved, every agent can recall it.';
      }
      case 'configure_agent': {
        const target = this.agent(s('agent_id') ?? '');
        if (target?.kind !== 'managed') throw new HttpError(404, 'no such agent — use team for ids');
        if (target.positionId === 'ceo' && me.id !== target.id)
          throw new HttpError(403, "only the owner sets the CEO's model");
        const patch: { model?: string; effort?: Effort } = {};
        if (s('model')) patch.model = s('model') as string;
        if (s('effort')) {
          const effort = s('effort') as Effort;
          if (!EFFORTS.includes(effort))
            throw new HttpError(400, `effort must be one of ${EFFORTS.join(', ')}`);
          patch.effort = effort;
        }
        if (!patch.model && !patch.effort) throw new HttpError(400, 'give a model and/or an effort');
        updateAgent(this.log, this.hub, target.id, patch);
        const what = [patch.model && `model ${patch.model}`, patch.effort && `effort ${patch.effort}`]
          .filter(Boolean)
          .join(', ');
        this.hub.publish(
          this.log.append({
            source: 'daemon',
            kind: 'message',
            agentId: target.id,
            text: `${me.name} set ${target.name}: ${what}${s('reason') ? ` — ${s('reason')}` : ''}`.slice(
              0,
              300,
            ),
          }),
        );
        return `${target.name} now uses ${what}.`;
      }
      case 'hire': {
        const parsed = HireRequest.safeParse({
          name: s('name'),
          departmentId: s('department_id'),
          positionId: s('position_id') || undefined,
          role: s('role') || undefined,
          provider: s('brain') || 'claude',
          ...(s('model') && s('model') !== 'default' ? { model: s('model') } : {}),
          ...(s('effort') ? { effort: s('effort') } : {}),
          toolTier: s('abilities') || undefined,
          instructions: s('instructions') || undefined,
          ...(s('works_in') === 'offivelle repo' || s('works_in') === 'my-world repo'
            ? { project: REPO_ROOT }
            : {}),
        });
        if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'invalid hire');
        this.admit(me.id);
        const approval = this.requestHire(me.id, parsed.data, s('reason'));
        return `Asked the owner: “${approval.title}” (${approval.id}). You'll be told when they decide.`;
      }
    }
    throw new HttpError(404, `unknown tool ${name}`);
  }
}
