import type { Activity, ToolRef } from './agent-event.ts';
import type { AppearanceState } from './appearance.ts';
import type { Automation } from './automations.ts';
import type { Company, Department, MadeProp } from './company.ts';
import type { Connection } from './connectors.ts';
import type { Room } from './floorplan.ts';
import type { InstalledItem } from './library.ts';
import type { Member } from './members.ts';
import type { Approval, Task } from './work.ts';

export type AgentKind = 'external' | 'managed';
export type Provider = 'claude' | 'codex' | 'ollama' | 'unknown';
export type AgentStatus = 'offline' | 'working' | 'thinking' | 'waiting' | 'idle';

export interface AgentProfile {
  name: string;
  role: string;
  kind: AgentKind;
  provider: Provider;
  departmentId: string;
  homeRoomId: string;
  deskSlotId: string;
  /** Catalog position (e.g. "ceo", "code-reviewer"); absent for custom roles. */
  positionId?: string;
  /** Working style (CEO only for now). */
  style?: string;
  /** Model alias ("opus", "sonnet"…); absent = CLI default. */
  model?: string;
  /** Effort level; absent = CLI default. */
  effort?: string;
  /** What runs may use: "talk" (default) or "workspace". */
  toolTier?: string;
  /** Extra standing instructions written for this agent (e.g. by the CEO when hiring). */
  instructions?: string;
  /** Git repository it works in (own worktree and branch); absent = its own folder. */
  project?: string;
  /** Risky actions the owner always allows for this agent (policy signatures, e.g. "git push"). */
  allow?: string[];
  /** Which person they look like (an avatar id, e.g. "Business_Male_03"); absent = picked for them. */
  appearance?: string;
  /** Their natural voice in conversations (e.g. "bf_emma"); absent or "" = one matching their look. */
  voice?: string;
  /**
   * Paused on their own, and why (e.g. they asked for the owner's OK too often): their background
   * work waits and new requests are refused until the owner resumes them. Absent or "" = working.
   */
  held?: string;
  /** Its own computer: absent or "" = none, "box" = a separate machine, "box-ask" = asks before it clicks or types. */
  computer?: string;
  /**
   * Which program runs the free local model (provider "ollama"): Ollama (absent or "ollama") or
   * Offivelle Cluster, the makers' local-AI app for Macs with an Apple chip.
   */
  engine?: 'ollama' | 'cluster';
}

export interface AgentState extends AgentProfile {
  id: string;
  status: AgentStatus;
  activity: Activity;
  tool?: ToolRef;
  /** A managed agent currently running as a Remote Control session (owner talks to it in the Claude app). */
  remote?: boolean;
  /** Set while a permission prompt is open for this agent. */
  pendingPermission?: { tool?: ToolRef; since: number };
  sessionId?: string;
  lastEventAt: number;
  lastText?: string;
  subagents: number;
  stats: {
    tools: number;
    errors: number;
    linesAdded: number;
    linesRemoved: number;
    costUsd: number;
  };
}

export interface WorldState {
  v: 1;
  seq: number;
  lastEventAt: number;
  company: Company;
  appearance: AppearanceState;
  agents: Record<string, AgentState>;
  departments: Record<string, Department>;
  /** Rooms added at runtime (new departments). The base building comes from the floor plan. */
  customRooms: Record<string, Room>;
  /** 3D objects the owner had made and placed, by id. */
  madeProps: Record<string, MadeProp>;
  /** Outside services the owner linked (no secrets), by id. */
  connections: Record<string, Connection>;
  /** Scripts that repeat agents' work with no AI (schedules, files, webhooks), by id. */
  automations: Record<string, Automation>;
  /** What the owner installed from the Library (templates, packs, tools, skills, programs, apps), by id. */
  installed: Record<string, InstalledItem>;
  /** People in the company besides the owner (roles, who is online), by id. */
  members: Record<string, Member>;
  /** Kill switch: every run stopped, nothing new starts (owner messages included) until released. */
  killswitch: boolean;
  /** Pause all: running turns finish, but no background work (tasks, updates) starts. */
  paused: boolean;
  totals: { costUsd: number; tools: number };
  /** Work given to agents, by id. */
  tasks: Record<string, Task>;
  /** Requests waiting for (or decided by) the owner, by id. */
  approvals: Record<string, Approval>;
  /** Latest subscription usage report from an agent run (Claude's 5-hour and 7-day windows). */
  quota?: {
    status: string;
    window?: string;
    resetsAt?: number;
    /** Use of each plan window: utilization 0–1, resetsAt in seconds. */
    windows?: Record<string, { utilization?: number; resetsAt?: number }>;
    /** Paid extra usage past the plan: whether it's allowed ("rejected" = off) and in use now. */
    overage?: { status?: string; using: boolean };
    at: number;
  };
  /**
   * The same for the ChatGPT plan, from the newest Codex run (kept apart: Claude's figures decide
   * when background work waits). Windows are named by their length: `five_hour`, `seven_day`, `30_day`.
   */
  codexQuota?: {
    status: string;
    windows: Record<string, { utilization?: number; resetsAt?: number }>;
    /** "free", "plus", "pro"… as Codex names it. */
    plan?: string;
    at: number;
  };
  /** Today's agent runs (UTC day): API-equivalent cost and tokens — what the plan absorbs. */
  today: { date: string; costUsd: number; inTok: number; outTok: number; turns: number };
}
