import type {
  AddConnection,
  AgentEvent,
  AppearanceCommand,
  AppearanceState,
  Approval,
  Automation,
  AutomationRun,
  CatalogConnector,
  CompanyMap,
  Connection,
  CreateDepartment,
  CreateTask,
  Department,
  DeviceReport,
  Hand,
  HandStatus,
  InviteMember,
  MadeProp,
  MakeProp,
  Member,
  Receipt,
  Room,
  SetupFix,
  SetupProfile,
  StarterJob,
  StepDetail,
  Task,
  UpdateAgent,
  UpdateAutomation,
  UpdateCompany,
  UpdateConnection,
  UpdateMember,
  UpdateProp,
  UsagePing,
} from '@offivelle/protocol';
import { DEMO } from '../demo/mode.ts';
import { ask, refused } from './errors.ts';

/** What the browser sends to link something (defaults are filled in by the daemon). */
export type AddConnectionInput = AddConnection extends infer T
  ? T extends { kind: 'mcp' }
    ? Partial<T> & { kind: 'mcp' }
    : T
  : never;

/** A saved website login as the screen sees it: never its values (daemon: safe/store.ts). */
export interface SavedLogin {
  id: string;
  site: string;
  label: string;
  usernameHint: string;
  agents: string[] | 'all';
  /** Bots that sign in with it without asking ("Always allow"). */
  trusted: string[];
  createdAt: number;
  usedAt?: number;
}

/** How a bot's own computer is doing (daemon: computer/computers.ts). */
export interface ComputerStatus {
  state: 'off' | 'starting' | 'ready' | 'error';
  detail: string;
  /** The address of its screen on this computer (while it runs). */
  view?: string;
  takenOver?: boolean;
}

/** One app reachable through the owner's Composio account (daemon: connectors/composio.ts). */
export interface ComposioApp {
  slug: string;
  name: string;
  about?: string;
  logo?: string;
  categories: string[];
  /** Works without signing in. */
  noSignIn: boolean;
  /** The owner's sign-in to it, if any, and whether it is working. */
  account?: { id: string; working: boolean };
}

// Every failure thrown from here is an ApiError whose message the owner can read (net/errors.ts).
async function get<T>(path: string): Promise<T> {
  const res = await ask(path);
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw refused(res.status, json);
  return json as T;
}

async function del(path: string): Promise<void> {
  const res = await ask(path, { method: 'DELETE' });
  if (!res.ok && res.status !== 204) {
    throw refused(res.status, (await res.json().catch(() => ({}))) as { error?: string });
  }
}

async function send<T>(method: 'POST' | 'PATCH' | 'PUT', path: string, body?: unknown): Promise<T> {
  const res = await ask(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw refused(res.status, json);
  return json as T;
}

/** The Telegram link: whether a chat is paired, and how much Telegram is shown. */
export interface TelegramInfo {
  connected: boolean;
  bot?: string;
  paired: boolean;
  owner?: string;
  short: boolean;
  /** How much Telegram shows: everything (default), titles only, or only that something is waiting. */
  shows: 'full' | 'titles' | 'waiting';
}

/** GET /v1/devices (Settings → Phone): who is signed in away from this Mac. */
export interface SignedIn {
  devices: Array<{
    id: string;
    name: string;
    via: 'wifi' | 'tailscale' | 'other';
    createdAt: number;
    lastSeenAt: number;
    /** Signed in with the Mac's main key, before phones had their own keys. */
    legacy?: boolean;
    /** The phone or browser asking. */
    current?: boolean;
  }>;
  members: Array<{ id: string; name: string; role: string; online: number; lastSeenAt?: number }>;
  telegram: TelegramInfo;
}

/** GET /v1/me: who is asking. `device` = the owner on a phone or another browser (not this Mac). */
export interface Me {
  id: string;
  name: string;
  role: string;
  device?: { id: string; name: string; via: 'wifi' | 'tailscale' | 'other' };
}

/** GET /v1/phone (Settings → Phone): how the owner's phone reaches Offivelle Bots. */
export interface PhoneStatus {
  /** Started from the source: Wi-Fi comes from `pnpm dev:phone`. */
  dev: boolean;
  wifi: { on: boolean; urls: string[] };
  tailscale: { state: 'missing' | 'stopped' | 'ready' | 'on'; name?: string; url?: string; error?: string };
  push: { devices: number };
}

/** GET /v1/usage: `preview` is exactly the next ping (its id is a placeholder until the owner says yes). */
export interface UsageStatus {
  enabled: boolean;
  /** The owner has answered (yes or no). */
  asked: boolean;
  preview: UsagePing;
  /** UTC day of the last ping that arrived. */
  lastSent?: string;
}

/** A character the owner brought (a .glb), rigged so agents can wear it as "char:<id>". */
export interface OwnCharacter {
  id: string;
  name: string;
  height: number;
  triangles: number;
  /** What the automatic rig measured or estimated. */
  notes: string[];
  createdAt: number;
}

/** Send a .glb as the request body (it can be large; JSON would make it a third bigger). */
async function uploadGlb<T>(path: string, file: File): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'model/gltf-binary' },
    body: file,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `upload failed (${res.status})`);
  return json as T;
}

export interface ChatAttachment {
  name: string;
  path: string;
  mime: string;
}

export interface ChatLine {
  seq: number;
  ts: number;
  /** "colleague" = another agent: a task for this agent, a report, a decision. */
  from: 'owner' | 'agent' | 'colleague';
  name?: string;
  content: string;
  /** The turn was cut short — offer "Send again". */
  retry?: boolean;
  /** The agent couldn't run until a setup step is done — offer that step. */
  fix?: SetupFix;
  attachments?: ChatAttachment[];
}

export interface OutgoingAttachment {
  name: string;
  mime: string;
  /** base64, no data: prefix */
  data: string;
}

export interface CliInfo {
  installed: boolean;
  version?: string;
  latest?: string;
  updateAvailable?: boolean;
}

export interface CodexModel {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort?: string;
}

export interface CodexInfo extends CliInfo {
  auth?: 'chatgpt' | 'apikey' | 'none';
  models: CodexModel[];
  /** The owner's own Codex defaults (used when an agent's model/effort is "Default"). */
  defaults: { model?: string; effort?: string };
}

export interface ClaudeModel {
  id: string;
  name: string;
  description?: string;
  section: string;
  efforts: string[];
}

export interface SystemInfo {
  claude: CliInfo & {
    models?: ClaudeModel[];
    aliases?: Record<string, string>;
    /** Claude Code's own report of its sign-in: whether, how ("claude.ai" = the plan) and which plan. */
    auth?: { loggedIn: boolean; authMethod?: string; subscriptionType?: string; missing?: boolean };
  };
  codex: CodexInfo;
  /** Ollama on this Mac (free, offline brains). */
  ollama?: {
    installed: boolean;
    running: boolean;
    models: Array<{ id: string; size?: string; tools: boolean; vision: boolean }>;
  };
  /** Offivelle Cluster, the makers' local-AI app (Macs with an Apple chip). */
  cluster?: ClusterInfo;
  /** This Offivelle Bots checkout — the default project for engineering agents. */
  repoRoot?: string;
  /** The desktop app: developer tools (Owner terminal, phone mode) are hidden. */
  packaged?: boolean;
}

/** URL of a file the owner attached to an agent chat. */
export function attachmentUrl(agentId: string, path: string): string {
  return `/v1/agents/${encodeURIComponent(agentId)}/files/${encodeURIComponent(path.replace(/^inbox\//, ''))}`;
}

export interface HireInput {
  name: string;
  departmentId: string;
  positionId?: string;
  role?: string;
  provider?: 'claude' | 'codex' | 'ollama';
  appearance?: string;
}

/**
 * Offivelle Cluster: `supported` = a Mac with an Apple chip; `models` = what the owner's Macs can
 * run (each on which Mac).
 */
export interface ClusterInfo {
  supported: boolean;
  installed: boolean;
  running: boolean;
  models: Array<{ id: string; mac?: string }>;
  /** The one a bot thinks with when it has no model of its own. */
  best?: string;
  /** The owner's Macs in Cluster, most free memory first; `url` null = this Mac. */
  macs?: Array<{ name: string; url: string | null; memoryGb: number; freeGb?: number }>;
}

/** A setup job (install, sign in, download) the first-run screens watch. */
export interface SetupJob {
  id: string;
  kind:
    | 'claude-install'
    | 'codex-install'
    | 'codex-login'
    | 'ollama-pull'
    | 'cluster-install'
    | 'cluster-model';
  status: 'running' | 'done' | 'failed';
  startedAt: number;
  endedAt?: number;
  progress?: number;
  lines: string[];
  result?: Record<string, string>;
  error?: string;
}

/** GET /v1/setup — which brains are ready, this computer, setup jobs, starter jobs. */
export interface SetupStatus {
  brains: {
    claude: {
      installed: boolean;
      version?: string;
      auth?: { loggedIn: boolean; authMethod?: string; subscriptionType?: string; missing?: boolean };
    };
    codex: {
      installed: boolean;
      version?: string;
      auth?: 'chatgpt' | 'apikey' | 'none';
      /** This version of Offivelle Bots comes with a newer Codex than the one it installed before. */
      update?: string;
    };
    ollama: { installed: boolean; running: boolean; models: string[]; toolModels?: string[] };
    /** Absent from an older daemon. */
    cluster?: ClusterInfo;
  };
  machine: { platform: string; arch: string; ramGb: number; freeRamGb: number; cores: number };
  jobs: SetupJob[];
  starterJobs: StarterJob[];
  /** Whether each installed AI tool still accepts everything Offivelle Bots passes to it. */
  compat?: { claude: ToolCompat; codex: ToolCompat };
}

/** `broken`: this version of the tool dropped options the app needs (named in `missing`). */
export interface ToolCompat {
  state: 'ok' | 'broken' | 'unknown';
  version?: string;
  missing: string[];
  newer: boolean;
}

/** A problem report or an idea, as /v1/report takes it. */
export interface ProblemReport {
  kind: 'problem' | 'idea';
  message: string;
  diagnostics?: Record<string, unknown>;
  pageErrors?: string;
}

export const api = {
  /** What a problem report would say about this computer and company, and whether it can be sent from here. */
  diagnostics: () => get<{ canSend: boolean; diagnostics: unknown }>('/v1/diagnostics'),
  sendReport: (report: ProblemReport) => send<{ ok: boolean }>('POST', '/v1/report', report),
  /** An agent's newest events, oldest first (its Screen tells them as a story). */
  agentStory: (id: string) =>
    DEMO
      ? import('../demo/source.ts').then((m) => m.demoStory(id))
      : get<{ events: AgentEvent[]; busy: boolean }>(`/v1/agents/${encodeURIComponent(id)}/story`),
  /** Crash reports: the owner's answer, whether they can be sent at all, and what waits for the answer. */
  crashes: () =>
    get<{
      choice: 'ask' | 'on' | 'off';
      canSend: boolean;
      waiting: Array<{ at: number; where: string; what: string; version: string; os: string }>;
    }>('/v1/crashes'),
  recordCrash: (where: string, what: string) =>
    send<{ done: 'kept' | 'sending' | 'dropped' }>('POST', '/v1/crashes', { where, what }),
  chooseCrashReports: (choice: 'on' | 'off') =>
    send<{ choice: 'on' | 'off'; sent: number }>('POST', '/v1/crashes/choice', { choice }),
  /** People besides the owner: invite (the answer carries the link to pass on), change, remove. */
  inviteMember: (input: InviteMember) => send<{ member: Member; link: string }>('POST', '/v1/members', input),
  reinviteMember: (id: string) =>
    send<{ link: string }>('POST', `/v1/members/${encodeURIComponent(id)}/invite`),
  updateMember: (id: string, patch: UpdateMember) =>
    send<Member>('PATCH', `/v1/members/${encodeURIComponent(id)}`, patch),
  removeMember: (id: string) => del(`/v1/members/${encodeURIComponent(id)}`),
  /** What people changed (the newest few hundred records). */
  audit: () => get<{ events: AgentEvent[] }>('/v1/audit'),
  /** API keys for paying per use: only whether one is saved and its last characters ever come back. */
  brainKeys: () =>
    get<{ keys: Record<'anthropic' | 'openai', { set: boolean; hint?: string }> }>('/v1/brains/keys'),
  setBrainKey: (provider: 'anthropic' | 'openai', key: string) =>
    send<{ keys: Record<'anthropic' | 'openai', { set: boolean; hint?: string }> }>(
      'POST',
      '/v1/brains/keys',
      {
        provider,
        key,
      },
    ),
  removeBrainKey: (provider: 'anthropic' | 'openai') => del(`/v1/brains/keys/${provider}`),
  /** One department as a team file to pass on (people and their instructions; no keys, chats or models). */
  teamFile: (departmentId: string) =>
    get<{ fileName: string; text: string }>(`/v1/departments/${encodeURIComponent(departmentId)}/team-file`),
  /** The automatic copies of the company's data, newest first, and the folder they are in. */
  backups: () =>
    get<{ dir: string; backups: Array<{ name: string; bytes: number; at: number }> }>('/v1/backups'),
  backupNow: () => send<{ path: string; bytes: number }>('POST', '/v1/backup'),
  /** Go back to a backup: the app restarts with it (`restarts`), or does at its next start. */
  restoreBackup: (name: string) => send<{ restarts: boolean }>('POST', '/v1/backups/restore', { name }),
  /** The company Map: what there is and how it hangs together. */
  map: () => get<CompanyMap>('/v1/map'),
  /** "Explain simply": the agent says in everyday words what its last job was (arrives as a message). */
  explainJob: (id: string) =>
    send<{ status: 'started' | 'queued' }>('POST', `/v1/agents/${encodeURIComponent(id)}/explain`),
  /** Put an agent's folders back as they were before a job (the undo can be undone the same way). */
  undoJob: (id: string, runId: string) =>
    send<{ receipt: Receipt | null }>('POST', `/v1/agents/${encodeURIComponent(id)}/undo`, { runId }),
  /** What one step was given and what came back (404 when nothing more was kept). */
  agentStep: (id: string, useId: string) =>
    get<StepDetail>(`/v1/agents/${encodeURIComponent(id)}/steps/${encodeURIComponent(useId)}`),
  /** Where this window can look at an agent's own files (a pass that runs out after some hours). */
  agentPreview: (id: string) =>
    DEMO
      ? import('../demo/source.ts').then((m) => ({ base: m.demoFiles(id) }))
      : get<{ base: string }>(`/v1/agents/${encodeURIComponent(id)}/preview`),
  appearance: (command: AppearanceCommand) => send<AppearanceState>('POST', '/v1/appearance', command),
  createDepartment: (input: CreateDepartment) =>
    send<{ department: Department; room: Room }>('POST', '/v1/departments', input),
  hireAgent: (input: HireInput) =>
    send<{ id: string; deskSlotId: string; roomId: string }>('POST', '/v1/agents', input),
  updateAgent: (id: string, patch: UpdateAgent) =>
    send<void>('PATCH', `/v1/agents/${encodeURIComponent(id)}`, patch),
  updateCompany: (patch: UpdateCompany) => send<void>('PATCH', '/v1/company', patch),
  chat: (id: string) =>
    get<{ messages: ChatLine[]; busy: boolean }>(`/v1/agents/${encodeURIComponent(id)}/chat`),
  say: (
    id: string,
    content: string,
    attachments: OutgoingAttachment[] = [],
    opts: { voice?: boolean } = {},
  ) =>
    send<{ status: 'started' | 'queued' }>('POST', `/v1/agents/${encodeURIComponent(id)}/chat`, {
      content,
      attachments,
      ...(opts.voice ? { voice: true } : {}),
    }),
  /** A voice conversation opened or closed (the agent's turns start sooner while it's open). */
  voice: (id: string, on: boolean) =>
    send<void>('POST', `/v1/agents/${encodeURIComponent(id)}/voice`, { on }),
  reset: (id: string) => send<void>('POST', `/v1/agents/${encodeURIComponent(id)}/reset`),
  endRemote: (id: string) => send<void>('POST', `/v1/agents/${encodeURIComponent(id)}/remote/end`),
  system: () => get<SystemInfo>('/v1/system'),
  phone: () => get<PhoneStatus>('/v1/phone'),
  setPhone: (patch: { wifi?: boolean; tailscale?: boolean }) => send<PhoneStatus>('PUT', '/v1/phone', patch),
  testNotification: () => send<{ delivered: number }>('POST', '/v1/push/test'),
  me: () => get<Me>('/v1/me'),
  /** A harmless request to the phone channels: whether Telegram is linked, how many phones get notifications. */
  testApproval: () =>
    send<{ approval: Approval; telegram: boolean; push: number }>('POST', '/v1/phone/test-approval'),
  devices: () => get<SignedIn>('/v1/devices'),
  signOutDevice: (id: string) => send<void>('POST', `/v1/devices/${encodeURIComponent(id)}/sign-out`),
  signOutAll: () => send<{ signedOut: number }>('POST', '/v1/devices/sign-out-all'),
  signOutMember: (id: string) => send<unknown>('POST', `/v1/members/${encodeURIComponent(id)}/sign-out`),
  telegramUnlink: () => send<TelegramInfo>('POST', '/v1/connectors/telegram/unlink'),
  createTask: (input: CreateTask) => send<Task>('POST', '/v1/tasks', input),
  cancelTask: (id: string) => send<Task>('POST', `/v1/tasks/${encodeURIComponent(id)}/cancel`),
  /** `fingerprint`: the request as the owner saw it — the Mac refuses the answer if it changed since. */
  decide: (
    id: string,
    decision: 'approve' | 'deny' | 'always',
    note?: string,
    args?: Record<string, string>,
    fingerprint?: string,
  ) =>
    send<Approval>('POST', `/v1/approvals/${encodeURIComponent(id)}`, {
      decision,
      ...(note ? { note } : {}),
      ...(args && Object.keys(args).length ? { args } : {}),
      ...(fingerprint ? { fingerprint } : {}),
    }),
  decideAll: (decision: 'approve' | 'deny') => send<Approval[]>('POST', '/v1/approvals', { decision }),
  integrations: () => get<{ huggingface: { connected: boolean; name?: string } }>('/v1/integrations'),
  connectHf: (token: string) =>
    send<{ connected: boolean; name: string }>('POST', '/v1/integrations/huggingface', { token }),
  disconnectHf: () => del('/v1/integrations/huggingface'),
  connectors: () =>
    get<{
      catalog: CatalogConnector[];
      telegram: TelegramInfo;
      redirectUrl: string;
    }>('/v1/connectors'),
  addConnector: (input: AddConnectionInput) =>
    send<{ connection?: Connection; authUrl?: string; bot?: string; link?: string }>(
      'POST',
      '/v1/connectors',
      input,
    ),
  reconnect: (id: string) =>
    send<{ connection: Connection; authUrl?: string }>(
      'POST',
      `/v1/connectors/${encodeURIComponent(id)}/connect`,
    ),
  updateConnector: (
    id: string,
    patch: UpdateConnection | { short: boolean } | { shows: TelegramInfo['shows'] },
  ) => send<Connection>('PATCH', `/v1/connectors/${encodeURIComponent(id)}`, patch),
  removeConnector: (id: string) => del(`/v1/connectors/${encodeURIComponent(id)}`),
  /** The apps Composio offers (most used first), each with the owner's sign-in to it if any. */
  composioApps: (opts: { search?: string; cursor?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.search) q.set('search', opts.search);
    if (opts.cursor) q.set('cursor', opts.cursor);
    return get<{ apps: ComposioApp[]; next?: string; connect?: boolean }>(
      `/v1/composio/apps${q.size ? `?${q}` : ''}`,
    );
  },
  /** The page (on Composio's site) where the owner signs in to one app. */
  composioConnect: (slug: string) =>
    send<{ url: string }>('POST', `/v1/composio/apps/${encodeURIComponent(slug)}/connect`),
  composioSignOut: (account: string) => del(`/v1/composio/accounts/${encodeURIComponent(account)}`),
  telegramPair: () => send<{ link: string }>('POST', '/v1/connectors/telegram/pair'),
  automation: (id: string) =>
    get<{ files: Array<{ path: string; content: string }>; inbox?: string; webhook?: string }>(
      `/v1/automations/${encodeURIComponent(id)}`,
    ),
  runAutomation: (id: string) => send<AutomationRun>('POST', `/v1/automations/${encodeURIComponent(id)}/run`),
  updateAutomation: (id: string, patch: UpdateAutomation) =>
    send<Automation>('PATCH', `/v1/automations/${encodeURIComponent(id)}`, patch),
  deleteAutomation: (id: string) => del(`/v1/automations/${encodeURIComponent(id)}`),
  makeProp: (input: Omit<MakeProp, 'height'> & { height?: number }) =>
    send<MadeProp>('POST', '/v1/props', input),
  updateProp: (id: string, patch: UpdateProp) =>
    send<MadeProp>('PATCH', `/v1/props/${encodeURIComponent(id)}`, patch),
  deleteProp: (id: string) => del(`/v1/props/${encodeURIComponent(id)}`),
  retryProp: (id: string) => send<MadeProp>('POST', `/v1/props/${encodeURIComponent(id)}/retry`),
  dream: () => send<{ status: 'started' | 'queued' }>('POST', '/v1/dream'),
  decisions: () =>
    get<{
      decisions: Array<{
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
      }>;
      stats: {
        total: number;
        rated: number;
        agreed: number;
        avgMs: number;
        calibration?: Array<{ from: number; rated: number; agreed: number }>;
        suggestedConfidence?: number;
      };
    }>('/v1/decisions'),
  hands: () => get<{ hands: Hand[]; status: HandStatus[] }>('/v1/hands'),
  /** The owner's own characters (rigged by the daemon) and 3D objects. */
  characters: () => get<{ characters: OwnCharacter[] }>('/v1/characters'),
  addCharacter: (file: File, opts: { name: string; height: number; turn: boolean }) =>
    uploadGlb<OwnCharacter>(
      `/v1/characters?name=${encodeURIComponent(opts.name)}&height=${opts.height}&turn=${opts.turn ? 1 : 0}`,
      file,
    ),
  deleteCharacter: (id: string) => del(`/v1/characters/${encodeURIComponent(id)}`),
  uploadProp: (file: File, opts: { name: string; roomId: string; height: number }) =>
    uploadGlb<MadeProp>(
      `/v1/props/upload?name=${encodeURIComponent(opts.name)}&roomId=${encodeURIComponent(opts.roomId)}&height=${opts.height}`,
      file,
    ),
  /** Anonymous usage counts: the owner's answer and the exact next ping. */
  usage: () => get<UsageStatus>('/v1/usage'),
  setUsage: (enabled: boolean) => send<UsageStatus>('POST', '/v1/usage', { enabled }),
  trySystem1: (kind: 'risk' | 'done', text: string) =>
    send<{ choice: string; confidence: number; reason: string; ms: number; model: string }>(
      'POST',
      '/v1/system1/try',
      { kind, text },
    ),
  rateDecision: (id: string, agree: boolean) =>
    send<void>('POST', `/v1/decisions/${encodeURIComponent(id)}/feedback`, { agree }),
  vault: () => get<{ enabled: boolean; path?: string; obsidian?: string; recent?: string[] }>('/v1/vault'),
  setup: () => get<SetupStatus>('/v1/setup'),
  setupJob: (id: string) => get<SetupJob>(`/v1/setup/jobs/${encodeURIComponent(id)}`),
  installClaude: () => send<SetupJob>('POST', '/v1/setup/claude/install'),
  /** `id`: a terminal to show on the setup screen. `window`: the sign-in opened in a window of its own (Windows). */
  claudeLogin: (cols: number, rows: number) =>
    send<{ id?: string; window?: boolean }>('POST', '/v1/setup/claude/login', { cols, rows }),
  installCodex: () => send<SetupJob>('POST', '/v1/setup/codex/install'),
  codexLogin: () => send<SetupJob>('POST', '/v1/setup/codex/login'),
  pullModel: (model: string) => send<SetupJob>('POST', '/v1/setup/ollama/pull', { model }),
  /** Offivelle Cluster with its own installer, and a model for it ("owner/name" on Hugging Face). */
  installCluster: () => send<SetupJob>('POST', '/v1/setup/cluster/install'),
  /** `node`: another of the owner's Macs (its address from Cluster); absent = this Mac. */
  clusterModel: (link: string, node?: string | null) =>
    send<SetupJob>('POST', '/v1/setup/cluster/model', node ? { link, node } : { link }),
  /** Saved website logins (no values ever come back). */
  safe: () => get<{ locked: boolean; weak: boolean; logins: SavedLogin[] }>('/v1/safe'),
  saveLogin: (l: {
    site: string;
    username: string;
    password: string;
    label?: string;
    agents: string[] | 'all';
  }) => send<SavedLogin>('POST', '/v1/safe', l),
  updateSavedLogin: (id: string, patch: { label?: string; agents?: string[] | 'all' }) =>
    send<SavedLogin>('PATCH', `/v1/safe/${encodeURIComponent(id)}`, patch),
  removeSavedLogin: (id: string) => del(`/v1/safe/${encodeURIComponent(id)}`),
  /** The bots' own computers: whether this computer can run them, and how each one is doing. */
  computers: () =>
    get<{ runtime: { ok: boolean; name?: string; detail: string }; agents: Record<string, ComputerStatus> }>(
      '/v1/computers',
    ),
  computerAction: (agentId: string, action: 'start' | 'stop' | 'take-over' | 'give-back') =>
    send<ComputerStatus>('POST', `/v1/agents/${encodeURIComponent(agentId)}/computer`, { action }),
  /** One tiny real turn with Claude or ChatGPT: does it really answer? */
  testBrain: (brain: 'claude' | 'codex') =>
    send<{ ok: boolean; seconds: number; why?: string; fix?: string }>('POST', `/v1/setup/${brain}/test`),
  device: (fresh = false) => get<DeviceReport>(`/v1/device${fresh ? '?fresh=1' : ''}`),
  deviceInternet: () => send<DeviceReport>('POST', '/v1/device/internet'),
  benchmarkModel: (model: string) =>
    send<{ model: string; tokensPerSec: number }>('POST', '/v1/device/benchmark', { model }),
  setupProfile: (profile: SetupProfile) => send<void>('POST', '/v1/setup/profile', profile),
  starterJob: (jobId: string, note?: string) =>
    send<Task>('POST', '/v1/setup/starter', { jobId, ...(note ? { note } : {}) }),
  vaultNote: (path: string) =>
    get<{ path: string; text: string; obsidian: string }>(`/v1/vault/note?path=${encodeURIComponent(path)}`),
  killswitch: (engaged: boolean) =>
    send<{ engaged: boolean; stopped: number }>('POST', '/v1/killswitch', { engaged }),
  pause: (paused: boolean) => send<{ paused: boolean }>('POST', '/v1/pause', { paused }),
  stopAgent: (id: string) => send<{ stopped: boolean }>('POST', `/v1/agents/${encodeURIComponent(id)}/stop`),
  updateCli: (cli: 'claude' | 'codex') =>
    send<{ ok: boolean; output: string; version?: string }>('POST', `/v1/system/${cli}/update`),
};
