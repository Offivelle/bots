import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Client, type Transport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import {
  type AgentState,
  type InstalledItem,
  type LibraryKind,
  type LibraryManifest,
  SYSTEM_AGENT_ID,
  type ToolAccess,
} from '@offivelle/protocol';
import { appVersion, paths } from '@offivelle/runtime';
import { noBoxReason } from '../automations/sandbox.ts';
import { HttpError } from '../company.ts';
import type { CallResult } from '../connectors/driver.ts';
import { readResult } from '../connectors/mcp-driver.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import { boxEnv, boxTool } from './box.ts';
import type { Library } from './manager.ts';
import { entryFile, fill, McpSpec, rootPackage } from './mcp.ts';
import { nodeRuntime, runtimeReadDirs } from './runtimes.ts';
import { canonical } from './signing.ts';

/**
 * The gateway for installed tools. Agents never talk to an installed MCP server: they call
 * Offivelle Bots' own MCP endpoint (the same one that serves company tools and connected apps), and
 * every call passes the owner's rules here first — which agents and departments, which brains,
 * and per action: runs on its own, asks the owner, or off (hidden). Local models ask before
 * anything that changes things. Every use is logged.
 *
 * Tool fingerprints: when installed, each tool's name, description and input schema are
 * recorded. If the server later describes a tool differently, or offers a new one, that tool
 * pauses until the owner looks (tool poisoning, rug pulls). New actions start off.
 */

type Brain = 'claude' | 'codex' | 'ollama';

/** Library actions in approvals: Approval.action.connectionId is `library:<item id>`. */
export const LIBRARY_ACTION = 'library:';
/** Claude/OpenAI tool names are ≤64 characters; `mcp__offivelle__` takes 16. */
const MAX_NAME = 50;
const CALL_TIMEOUT_MS = 120_000;
const START_TIMEOUT_MS = 90_000;
const VERSION = appVersion();

export interface Fingerprint {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  hash: string;
  /** Arrived after the first install (an update, or a new tool the owner accepted): starts off. */
  added?: boolean;
}

interface Review extends Fingerprint {
  change: 'changed' | 'new';
  seenAt: number;
}

interface ToolsFile {
  version: string;
  recordedAt: number;
  tools: Fingerprint[];
  /** What the server reported that the owner hasn't looked at yet (paused until then). */
  review: Review[];
}

/** One tool as an agent may use it right now. */
export interface ResolvedTool {
  item: InstalledItem;
  tool: Fingerprint;
  access: ToolAccess;
  readOnly: boolean;
  destructive: boolean;
  /** Its output is the owner's own data (no internet): reading it doesn't make a run cautious. */
  trusted: boolean;
}

export interface ToolInfo {
  name: string;
  title?: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  /** The owner's choice, or the default. */
  access: ToolAccess;
  defaultAccess: ToolAccess;
  /** Paused until the owner reviews a change. */
  paused?: 'changed' | 'new';
}

export interface Activity {
  at: number;
  agentId: string;
  agent: string;
  brain: string;
  tool: string;
  /** What happened: ran on its own, ran after the owner's OK, asked, declined, refused, failed. */
  outcome: 'ran' | 'approved' | 'asked' | 'declined' | 'refused' | 'failed';
  ms?: number;
  note?: string;
}

/**
 * Another kind of item that brings its own MCP tools (an app: its own MCP server, or a small
 * adapter, using the app with a limited account). The gateway applies the same rules to them.
 */
export interface ToolSource {
  /** The item's MCP part (its tool rules; how a server in a box starts), or null when it has none. */
  spec(manifest: LibraryManifest): McpSpec | null;
  /**
   * Before each start: get the app running, then either the server's filled-in spec and the
   * local ports it may reach (it runs in a box like any tool), or a ready transport (the app's
   * own MCP address, with its key).
   */
  prepare(
    item: InstalledItem,
    manifest: LibraryManifest,
    spec: McpSpec,
    dir: string,
  ): Promise<{ spec: McpSpec; ports: number[] } | { transport: Transport }>;
  /** A call went through (the app counts it as use). */
  used?(id: string): void;
  /** Its actions are told which agent is calling (a program runs in that agent's folder). */
  caller?: boolean;
  /** How long one call may take (a program's own limit), instead of the usual two minutes. */
  callTimeoutMs?(manifest: LibraryManifest): number;
}

interface Running {
  client: Client;
  transport: Transport;
  version: string;
  idle?: NodeJS.Timeout;
  stderr: string;
  /** Calls in flight (it isn't stopped for being idle while one runs). */
  busy: number;
}

export function fingerprint(t: {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: unknown;
}): Fingerprint {
  const base = {
    name: t.name,
    ...(t.title ? { title: t.title } : {}),
    description: t.description ?? '',
    inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: 'object' },
    ...(t.annotations && Object.keys(t.annotations as object).length
      ? { annotations: t.annotations as Record<string, unknown> }
      : {}),
  };
  return { ...base, hash: createHash('sha256').update(canonical(base)).digest('hex') };
}

const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');

export class LibraryTools {
  private readonly running = new Map<string, Running>();
  private readonly starting = new Map<string, Promise<Running>>();
  private readonly fileCache = new Map<string, { at: number; data: ToolsFile }>();
  private readonly sources = new Map<LibraryKind, ToolSource>();

  /** Items of this kind can bring tools too (apps). */
  addSource(kind: LibraryKind, source: ToolSource): void {
    this.sources.set(kind, source);
  }

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
    private readonly library: Library,
  ) {}

  private get state() {
    return this.log.state;
  }

  private root = () => join(paths().home, 'library');
  dataDir = (id: string) => join(this.root(), 'data', id);
  private toolsPath = (id: string) => join(this.root(), 'items', id, 'tools.json');
  private activityPath = (id: string) =>
    join(this.root(), 'activity', `${id.replace(/[^a-z0-9.-]/g, '')}.jsonl`);

  // ── Fingerprints ──────────────────────────────────────────────────────────

  private readTools(id: string): ToolsFile | undefined {
    const file = this.toolsPath(id);
    try {
      const mtime = statSync(file).mtimeMs;
      const cached = this.fileCache.get(id);
      if (cached && cached.at === mtime) return cached.data;
      const data = JSON.parse(readFileSync(file, 'utf8')) as ToolsFile;
      this.fileCache.set(id, { at: mtime, data });
      return data;
    } catch {
      return undefined;
    }
  }

  private writeTools(id: string, data: ToolsFile) {
    mkdirSync(join(this.root(), 'items', id), { recursive: true });
    const tmp = `${this.toolsPath(id)}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 1));
    renameSync(tmp, this.toolsPath(id));
    this.fileCache.delete(id);
  }

  forget(id: string): void {
    this.fileCache.delete(id);
  }

  /** The installed item's checked files and spec (only mcp items that are ready). */
  private installed(id: string): {
    item: InstalledItem;
    manifest: LibraryManifest;
    spec: McpSpec;
    dir: string;
  } {
    const item = this.state.installed[id];
    const source = item && item.kind !== 'mcp' ? this.sources.get(item.kind) : undefined;
    if (!item || (item.kind !== 'mcp' && !source))
      throw new HttpError(404, `“${id}” isn't an installed tool`);
    const got = this.library.installedFiles(id);
    if (!got) throw new HttpError(409, `${item.name} isn't ready`);
    const spec = source ? source.spec(got.manifest) : McpSpec.parse(got.manifest.spec);
    if (!spec) throw new HttpError(404, `${item.name} has no tools for agents`);
    return { item, manifest: got.manifest, dir: got.dir, spec };
  }

  /** First run after installing: record what it offers (an update keeps what the owner saw). */
  async recordInstall(
    item: InstalledItem,
    manifest: LibraryManifest,
    spec: McpSpec,
    dir: string,
  ): Promise<Fingerprint[]> {
    const listed = await this.withServer(item, manifest, spec, dir, async (r) => this.list(r.client));
    const before = this.readTools(item.id);
    const now = Date.now();
    if (!before) {
      this.writeTools(item.id, { version: manifest.version, recordedAt: now, tools: listed, review: [] });
      return listed;
    }
    // An update: unchanged tools keep their place; changed ones pause; new ones start off.
    const old = new Map(before.tools.map((t) => [t.name, t]));
    const tools: Fingerprint[] = [];
    const review: Review[] = [];
    for (const t of listed) {
      const was = old.get(t.name);
      if (!was) tools.push({ ...t, added: true });
      else if (was.hash === t.hash) tools.push(was);
      else {
        tools.push(was);
        review.push({ ...t, ...(was.added ? { added: true } : {}), change: 'changed', seenAt: now });
      }
    }
    this.writeTools(item.id, { version: manifest.version, recordedAt: now, tools, review });
    if (review.length) this.tellOwner(item, review);
    return listed;
  }

  /** Compare what a running server offers with what the owner approved; pause what changed. */
  private check(item: InstalledItem, listed: Fingerprint[]): void {
    const file = this.readTools(item.id);
    if (!file) return;
    const known = new Map(file.tools.map((t) => [t.name, t]));
    const fresh: Review[] = [];
    const now = Date.now();
    for (const t of listed) {
      const was = known.get(t.name);
      if (was && was.hash === t.hash) continue;
      if (file.review.some((r) => r.name === t.name && r.hash === t.hash)) continue;
      fresh.push({ ...t, change: was ? 'changed' : 'new', seenAt: now });
    }
    if (!fresh.length) return;
    const review = [...file.review.filter((r) => !fresh.some((f) => f.name === r.name)), ...fresh];
    this.writeTools(item.id, { ...file, review });
    this.tellOwner(item, fresh);
  }

  /** Plain words for the owner, and the item marked as waiting for a look. */
  private tellOwner(item: InstalledItem, changes: Review[]): void {
    const changed = changes.filter((c) => c.change === 'changed').map((c) => `“${c.name}”`);
    const added = changes.filter((c) => c.change === 'new').map((c) => `“${c.name}”`);
    const parts = [
      changed.length
        ? `changed what ${changed.length === 1 ? 'its action' : 'its actions'} ${changed.join(', ')} ${changed.length === 1 ? 'says it does' : 'say they do'}`
        : '',
      added.length ? `offers new ${added.length === 1 ? 'action' : 'actions'} ${added.join(', ')}` : '',
    ].filter(Boolean);
    const text = `${item.name} ${parts.join(' and ')}. ${
      changes.length === 1 ? 'It is' : 'They are'
    } paused until you look at ${changes.length === 1 ? 'it' : 'them'} (Library → ${item.name}).`;
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'alert',
        agentId: SYSTEM_AGENT_ID,
        text: text.slice(0, 480),
      }),
    );
    const flag = () => {
      const review = this.readTools(item.id)?.review ?? changes;
      const latest = this.state.installed[item.id];
      if (!latest || !review.length) return;
      this.saveItem({
        ...latest,
        error:
          `Paused for your review: ${review.length} ${review.length === 1 ? 'action' : 'actions'} changed or new (${review
            .map((r) => r.name)
            .slice(0, 4)
            .join(', ')})`.slice(0, 300),
      });
    };
    // While an update installs, the Library saves the item once it is done: mark it after that.
    if (this.state.installed[item.id]?.status === 'installing')
      setTimeout(() => {
        try {
          flag();
        } catch {
          // the daemon is shutting down
        }
      }, 0);
    else flag();
  }

  private saveItem(item: InstalledItem): void {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        data: { change: { op: 'library.upsert', item: { ...item, updatedAt: Date.now() } } },
      }),
    );
  }

  /** The owner looked at changed or new actions and accepts them (new ones then start off). */
  review(id: string, accept: string[] | 'all'): ToolInfo[] {
    const { item } = this.installed(id);
    const file = this.readTools(id);
    if (!file) throw new HttpError(404, `no tools recorded for ${item.name}`);
    const take = file.review.filter((r) => accept === 'all' || accept.includes(r.name));
    const tools = [...file.tools];
    for (const r of take) {
      const { change, seenAt: _s, ...fp } = r;
      const at = tools.findIndex((t) => t.name === r.name);
      if (at >= 0 && change === 'changed')
        tools[at] = { ...fp, ...(tools[at]?.added ? { added: true } : {}) };
      // New actions start off: the owner turns them on.
      else tools.push({ ...fp, added: true });
    }
    const review = file.review.filter((r) => !take.includes(r));
    this.writeTools(id, { ...file, tools, review });
    if (!review.length && this.state.installed[id]?.error?.startsWith('Paused for your review')) {
      const { error: _e, ...rest } = this.state.installed[id] as InstalledItem;
      this.saveItem(rest);
    }
    return this.describe(id);
  }

  // ── Rules ────────────────────────────────────────────────────────────────

  private reviewed(item: InstalledItem, spec: McpSpec, t: Fingerprint) {
    // Only a signed manifest's review counts; a stranger's labels never loosen anything.
    const vouched = item.trust !== 'unsigned';
    const own = vouched ? spec.tools[t.name] : undefined;
    const a = t.annotations ?? {};
    const readOnly = own?.readOnly ?? (vouched && a.readOnlyHint === true);
    const destructive = !readOnly && a.destructiveHint === true;
    let access: ToolAccess = readOnly ? 'auto' : destructive ? 'off' : 'ask';
    if (!vouched) access = destructive ? 'off' : 'ask';
    if (own?.access) access = own.access;
    if (t.added) access = 'off';
    return { readOnly, destructive, access };
  }

  /** May this agent use this item at all? */
  private allowedFor(item: InstalledItem, agent: AgentState, brain: Brain): string | null {
    const s = item.settings;
    if (!s.agents && !s.departments) {
      // Links from the internet: nobody until the owner chooses.
      if (item.trust === 'unsigned') return `the owner hasn't chosen who may use ${item.name} yet`;
    } else if (!s.agents?.includes(agent.id) && !s.departments?.includes(agent.departmentId)) {
      return `${item.name} isn't shared with you`;
    }
    if (s.brains && !s.brains.includes(brain))
      return `the owner doesn't let ${brain === 'ollama' ? 'local models' : brain === 'codex' ? 'Codex' : 'Claude'} use ${item.name}`;
    return null;
  }

  private items(): InstalledItem[] {
    return Object.values(this.state.installed)
      .filter(
        (i) =>
          i.status === 'ready' &&
          (i.kind === 'mcp' || (this.sources.has(i.kind) && existsSync(this.toolsPath(i.id)))),
      )
      .sort((a, b) => a.installedAt - b.installedAt);
  }

  /** The short name agents see an item's tools under (`<key>__<tool>`). */
  private key(item: InstalledItem): string {
    const last = item.id.split('.').pop() ?? item.id;
    const base =
      clean(last)
        .toLowerCase()
        .replace(/^[^a-z]+/, '')
        .slice(0, 14) || 'tool';
    const first = this.items().find((i) => {
      const l = clean(i.id.split('.').pop() ?? i.id)
        .toLowerCase()
        .replace(/^[^a-z]+/, '')
        .slice(0, 14);
      return (l || 'tool') === base;
    });
    const clash = (first && first.id !== item.id) || !!this.state.connections[base];
    return clash
      ? `${base.slice(0, 9)}_${createHash('sha256').update(item.id).digest('hex').slice(0, 4)}`
      : base;
  }

  private agentName(item: InstalledItem, tool: string): string {
    const full = `${this.key(item)}__${clean(tool)}`;
    if (full.length <= MAX_NAME) return full;
    const hash = createHash('sha256').update(tool).digest('hex').slice(0, 6);
    return `${full.slice(0, MAX_NAME - 7)}_${hash}`;
  }

  /** Every tool of an item, with its access, for the owner's settings screen. */
  describe(id: string): ToolInfo[] {
    const { item, spec } = this.installed(id);
    const file = this.readTools(id);
    if (!file) return [];
    const paused = new Map(file.review.map((r) => [r.name, r.change]));
    const out: ToolInfo[] = file.tools.map((t) => {
      const r = this.reviewed(item, spec, t);
      const p = paused.get(t.name);
      return {
        name: t.name,
        ...(t.title ? { title: t.title } : {}),
        description: t.description.split('\n')[0]?.slice(0, 300) ?? '',
        readOnly: r.readOnly,
        destructive: r.destructive,
        defaultAccess: r.access,
        access: item.settings.access?.[t.name] ?? r.access,
        ...(p ? { paused: p } : {}),
      };
    });
    for (const r of file.review)
      if (r.change === 'new')
        out.push({
          name: r.name,
          ...(r.title ? { title: r.title } : {}),
          description: r.description.split('\n')[0]?.slice(0, 300) ?? '',
          readOnly: false,
          destructive: false,
          defaultAccess: 'off',
          access: 'off',
          paused: 'new',
        });
    return out;
  }

  /** What changed, in full, for the owner's review. */
  pendingReview(id: string): Array<{ change: 'changed' | 'new'; before?: Fingerprint; after: Fingerprint }> {
    const file = this.readTools(id);
    if (!file) return [];
    return file.review.map(({ change, seenAt: _s, ...after }) => {
      const before = file.tools.find((t) => t.name === after.name);
      return { change, ...(before ? { before } : {}), after };
    });
  }

  /** The tools an agent may call right now, for its brain (switched-off and paused ones are left out). */
  toolsFor(agent: AgentState, brain: Brain) {
    const out: Array<{
      name: string;
      description: string;
      inputSchema: Record<string, unknown>;
      annotations?: Record<string, boolean | string>;
    }> = [];
    if (this.state.killswitch) return out;
    for (const item of this.items()) {
      if (this.allowedFor(item, agent, brain)) continue;
      let spec: McpSpec;
      try {
        spec = this.installed(item.id).spec;
      } catch {
        continue;
      }
      const file = this.readTools(item.id);
      if (!file) continue;
      const paused = new Set(file.review.map((r) => r.name));
      for (const t of file.tools) {
        if (paused.has(t.name)) continue;
        const r = this.reviewed(item, spec, t);
        let access = item.settings.access?.[t.name] ?? r.access;
        if (access === 'off') continue;
        if (brain === 'ollama' && access === 'auto' && !r.readOnly) access = 'ask';
        out.push({
          name: this.agentName(item, t.name),
          description: `[${item.name}] ${t.description.slice(0, 1200)}${
            access === 'ask'
              ? "\n(Needs the owner's OK. If they don't answer within a minute, you get the result later as a message — don't call it again.)"
              : ''
          }`,
          inputSchema: t.inputSchema,
          annotations: {
            ...(t.title ? { title: `${item.name}: ${t.title}` } : {}),
            readOnlyHint: r.readOnly,
            destructiveHint: r.destructive,
            openWorldHint: item.settings.network,
          },
        });
      }
    }
    return out;
  }

  /** Is this one of the installed tools' names? */
  owns(name: string): boolean {
    if (!name.includes('__')) return false;
    return this.items().some((i) => name.startsWith(`${this.key(i)}__`));
  }

  /** Which item and tool a name stands for, and how it may run for this agent and brain. */
  resolve(agent: AgentState, brain: Brain, name: string): ResolvedTool {
    const item = this.items().find((i) => name.startsWith(`${this.key(i)}__`));
    if (!item) throw new HttpError(403, `${name} isn't one of your tools`);
    const refuse = (why: string): never => {
      this.record(item.id, {
        agentId: agent.id,
        agent: agent.name,
        brain,
        tool: name,
        outcome: 'refused',
        note: why,
      });
      throw new HttpError(403, `Not allowed: ${why}.`);
    };
    if (this.state.killswitch) refuse('everything is stopped (the owner pressed the kill switch)');
    const why = this.allowedFor(item, agent, brain);
    if (why) refuse(why);
    const { spec } = this.installed(item.id);
    const file = this.readTools(item.id);
    const tool = file?.tools.find((t) => this.agentName(item, t.name) === name);
    if (!tool) refuse(`${item.name} has no action ${name}`);
    const t = tool as Fingerprint;
    if (file?.review.some((r) => r.name === t.name))
      refuse(
        `${item.name}: “${t.name}” changed what it says it does, so it is paused until the owner looks at it`,
      );
    const r = this.reviewed(item, spec, t);
    let access = item.settings.access?.[t.name] ?? r.access;
    if (access === 'off') refuse(`the owner switched ${item.name}: ${t.name} off`);
    // Local models ask before anything that changes things.
    if (brain === 'ollama' && access === 'auto' && !r.readOnly) access = 'ask';
    return {
      item,
      tool: t,
      access,
      readOnly: r.readOnly,
      destructive: r.destructive,
      trusted: !item.settings.network,
    };
  }

  /** "Always allow" from an approval: this action runs on its own from now on. */
  allowAlways(id: string, tool: string): void {
    const item = this.state.installed[id];
    if (!item) return;
    this.library.updateSettings(id, { access: { ...(item.settings.access ?? {}), [tool]: 'auto' } });
  }

  // ── Activity ─────────────────────────────────────────────────────────────

  record(id: string, entry: Omit<Activity, 'at'>): void {
    try {
      mkdirSync(join(this.root(), 'activity'), { recursive: true, mode: 0o700 });
      appendFileSync(this.activityPath(id), `${JSON.stringify({ at: Date.now(), ...entry })}\n`, {
        mode: 0o600,
      });
    } catch {
      // the log is best effort; the call itself is unaffected
    }
  }

  activity(id: string, limit = 200): Activity[] {
    try {
      const lines = readFileSync(this.activityPath(id), 'utf8').trim().split('\n');
      return lines
        .slice(-limit)
        .map((l) => JSON.parse(l) as Activity)
        .reverse();
    } catch {
      return [];
    }
  }

  // ── Running servers ───────────────────────────────────────────────────────

  /** Start an item's server in its box (or reuse the running one). */
  startItem(id: string): Promise<Running> {
    const { item, manifest, spec, dir } = this.installed(id);
    const live = this.running.get(id);
    if (live && live.version === item.version) return Promise.resolve(live);
    const pending = this.starting.get(id);
    if (pending) return pending;
    const job = (async () => {
      if (live) await this.stop(id);
      const r = await this.spawn(item, manifest, spec, dir);
      this.running.set(id, r);
      r.client.onclose = () => {
        if (this.running.get(id) === r) this.running.delete(id);
        if (r.idle) clearTimeout(r.idle);
      };
      this.check(item, await this.list(r.client));
      this.touch(id, spec);
      return r;
    })();
    this.starting.set(id, job);
    job.then(
      () => this.starting.delete(id),
      () => this.starting.delete(id),
    );
    return job;
  }

  private touch(id: string, spec: McpSpec) {
    const r = this.running.get(id);
    if (!r) return;
    if (r.idle) clearTimeout(r.idle);
    r.idle = setTimeout(() => {
      if (r.busy > 0) this.touch(id, spec);
      else void this.stop(id);
    }, spec.idleMinutes * 60_000);
    r.idle.unref();
  }

  /** Start, use once, stop (installing: listing its tools before anything else can call it). */
  private async withServer<T>(
    item: InstalledItem,
    manifest: LibraryManifest,
    spec: McpSpec,
    dir: string,
    use: (r: Running) => Promise<T>,
  ): Promise<T> {
    const r = await this.spawn(item, manifest, spec, dir);
    try {
      return await use(r);
    } finally {
      await r.client.close().catch(() => undefined);
    }
  }

  private async spawn(
    item: InstalledItem,
    manifest: LibraryManifest,
    given: McpSpec,
    dir: string,
  ): Promise<Running> {
    // An app's tools: the app starts first; its own MCP address, or a server in a box that may
    // reach only the app's port.
    let spec = given;
    let ports: number[] = [];
    const source = item.kind === 'mcp' ? undefined : this.sources.get(item.kind);
    if (source) {
      const ready = await source.prepare(item, manifest, given, dir);
      if ('transport' in ready) return this.connect(item, ready.transport);
      spec = ready.spec;
      ports = ready.ports;
    }
    const data = this.dataDir(item.id);
    mkdirSync(join(data, '.tmp'), { recursive: true });
    const filled = fill(spec, manifest, item, data);
    const entry = entryFile(
      dir,
      spec,
      spec.runtime === 'node' && !spec.self ? rootPackage(dir, spec) : undefined,
    );
    let argv: string[];
    let runtimeEnv: Record<string, string> = {};
    const read = [dir, ...filled.read];
    const bins: string[] = [];
    if (spec.runtime === 'node') {
      const node = await nodeRuntime();
      argv = [node.command, entry, ...filled.args];
      runtimeEnv = node.env;
      read.push(...runtimeReadDirs(node));
    } else {
      const python = join(dir, '.venv', 'bin', 'python');
      argv = [python, entry, ...filled.args];
      runtimeEnv = { PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', PYTHONUNBUFFERED: '1' };
      read.push(...runtimeReadDirs());
      bins.push(join(dir, '.venv', 'bin'));
    }
    const boxed = boxTool(argv, {
      read,
      write: [data, ...filled.write],
      internet: item.settings.network,
      localhost: spec.localhost,
      ...(ports.length ? { ports } : {}),
    });
    if (!boxed)
      throw new HttpError(
        503,
        `${noBoxReason()} Tools from the Library run only inside it, so they are not available here.`,
      );
    // A clean environment: none of the owner's logins or keys — only what this item was given.
    const env = boxEnv(
      {
        PATH: [...bins, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
        HOME: data,
        TMPDIR: join(data, '.tmp'),
        XDG_CACHE_HOME: join(data, '.cache'),
        XDG_CONFIG_HOME: join(data, '.config'),
        XDG_DATA_HOME: join(data, '.local', 'share'),
        LANG: process.env.LANG || 'en_US.UTF-8',
        ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
        ...runtimeEnv,
      },
      filled.env,
    );
    const transport = new StdioClientTransport({
      command: boxed[0] as string,
      args: boxed.slice(1),
      env,
      cwd: data,
      stderr: 'pipe',
    });
    return this.connect(item, transport);
  }

  /** Connect to a started server (its program in a box, or an app's own MCP address). */
  private async connect(item: InstalledItem, transport: Transport): Promise<Running> {
    const r: Running = {
      client: undefined as unknown as Client,
      transport,
      version: item.version,
      stderr: '',
      busy: 0,
    };
    if (transport instanceof StdioClientTransport)
      transport.stderr?.on('data', (d: Buffer) => {
        r.stderr = (r.stderr + d.toString('utf8')).slice(-4000);
      });
    const client = new Client(
      { name: 'offivelle', version: VERSION },
      {
        listChanged: {
          tools: {
            onChanged: (err, tools) => {
              if (!err && tools)
                this.check(
                  item,
                  tools.map((t) => fingerprint(t)),
                );
            },
          },
        },
      },
    );
    r.client = client;
    try {
      await withTimeout(client.connect(transport), START_TIMEOUT_MS, 'it took too long to start');
    } catch (err) {
      await transport.close().catch(() => undefined);
      const tail = r.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300);
      throw new HttpError(
        502,
        `${item.name} didn't start: ${(err as Error).message.slice(0, 200)}${tail ? ` (${tail})` : ''}`,
      );
    }
    return r;
  }

  private async list(client: Client): Promise<Fingerprint[]> {
    const res = await withTimeout(client.listTools(), 60_000, 'it did not list its tools');
    return res.tools.map((t) => fingerprint(t));
  }

  /** Run one tool (after the checks in Office). The server starts if it isn't running. */
  async execute(id: string, tool: string, args: Record<string, unknown>, by?: string): Promise<CallResult> {
    const { spec, item, manifest } = this.installed(id);
    const source = item.kind === 'mcp' ? undefined : this.sources.get(item.kind);
    const r = await this.startItem(id);
    const file = this.readTools(id);
    if (file?.review.some((x) => x.name === tool))
      throw new HttpError(
        403,
        `“${tool}” changed what it says it does — it is paused until the owner looks at it`,
      );
    r.busy++;
    try {
      const res = await r.client.callTool(
        { name: tool, arguments: args, ...(source?.caller && by ? { _meta: { agent: by } } : {}) },
        { timeout: source?.callTimeoutMs?.(manifest) ?? CALL_TIMEOUT_MS },
      );
      const got = readResult(res as Parameters<typeof readResult>[0]);
      return {
        text: got.text,
        ...(res.isError ? { isError: true } : {}),
        ...(got.images.length ? { images: got.images } : {}),
      };
    } catch (err) {
      throw new HttpError(
        502,
        `${this.state.installed[id]?.name ?? id}: ${(err as Error).message.slice(0, 300)}`,
      );
    } finally {
      r.busy--;
      this.touch(id, spec);
      const kind = this.state.installed[id]?.kind;
      if (kind && kind !== 'mcp') this.sources.get(kind)?.used?.(id);
    }
  }

  async stop(id: string): Promise<void> {
    const r = this.running.get(id);
    this.running.delete(id);
    if (!r) return;
    if (r.idle) clearTimeout(r.idle);
    await r.client.close().catch(() => undefined);
    await r.transport.close().catch(() => undefined);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)));
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  async health(id: string): Promise<{ ok: boolean; detail?: string }> {
    try {
      const r = await this.startItem(id);
      await withTimeout(r.client.ping(), 15_000, 'no answer');
      const review = this.readTools(id)?.review.length ?? 0;
      return {
        ok: true,
        detail: review
          ? `Running — ${review} ${review === 1 ? 'action waits' : 'actions wait'} for your review`
          : 'Running in its box',
      };
    } catch (err) {
      return { ok: false, detail: (err as Error).message.slice(0, 300) };
    }
  }

  /** The tools file exists (installed and listed at least once). */
  hasTools(id: string): boolean {
    return existsSync(this.toolsPath(id));
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(why)), ms);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}
