import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AddConnection,
  type Connection,
  type ConnectorTool,
  defaultAccess,
  type ToolAccess,
  type UpdateConnection,
} from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';
import { HttpError } from '../company.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import { CalendarDriver } from './calendar.ts';
import { catalogEntry } from './catalog.ts';
import { ComposioDriver, type ComposioSecret, checkComposioKey, newComposioUser } from './composio.ts';
import { type CallResult, type Driver, type DriverTool, NeedsLogin } from './driver.ts';
import { EmailDriver } from './email.ts';
import { McpDriver, type McpSecret } from './mcp-driver.ts';
import { ShopifyDriver, type ShopifySecret, shopDomain } from './shopify.ts';
import { readSecret, removeSecret, writeSecret } from './store.ts';
import { TELEGRAM_ID } from './telegram.ts';
import { publishConnection, unpublishConnection } from './world.ts';

/** Agents see connector tools as `<connection>__<tool>` beside the company tools. */
export const SEP = '__';
/** Claude/OpenAI tool names are ≤64 characters; `mcp__offivelle__` takes 16. */
const MAX_NAME = 50;

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean | string>;
}

/** A connector tool as one agent may use it. */
export interface Resolved {
  connection: Connection;
  tool: DriverTool;
  access: ToolAccess;
}

/** Other kinds of connectors (email, calendar, browser) register how they're built. */
export type DriverFactory = (id: string) => Driver;

function agentToolName(connectionId: string, tool: string): string {
  const clean = tool.replace(/[^A-Za-z0-9_-]/g, '_');
  const full = `${connectionId}${SEP}${clean}`;
  if (full.length <= MAX_NAME) return full;
  const hash = createHash('sha256').update(tool).digest('hex').slice(0, 6);
  return `${full.slice(0, MAX_NAME - 7)}_${hash}`;
}

const toolsFile = (id: string) => join(paths().runtime, 'connectors', `${id}.tools.json`);

/**
 * Every outside service the owner linked: connecting (and signing in), the tools each one
 * offers, and who may use them. The daemon is the only client — agents reach these tools
 * through Offivelle Bots' own MCP endpoint, so every call passes the same checks whatever brain
 * (Claude, Codex, a local model) the agent runs on, and no agent ever holds a key.
 */
export class Connectors {
  private readonly drivers = new Map<string, Driver>();
  private readonly tools = new Map<string, DriverTool[]>();
  private readonly factories: Partial<Record<Connection['kind'], DriverFactory>> = {
    mcp: (id) => new McpDriver(id),
    email: (id) => new EmailDriver(id),
    calendar: (id) => new CalendarDriver(id),
    shopify: (id) => new ShopifyDriver(id),
    composio: (id) => new ComposioDriver(id),
  };

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
  ) {}

  register(kind: Connection['kind'], factory: DriverFactory): void {
    this.factories[kind] = factory;
  }

  private get state() {
    return this.log.state;
  }

  private connection(id: string): Connection {
    const c = this.state.connections[id];
    if (!c) throw new HttpError(404, `no connection "${id}"`);
    return c;
  }

  private save(c: Connection, text?: string) {
    publishConnection(this.log, this.hub, { ...c, updatedAt: Date.now() }, text);
  }

  private driver(c: Connection): Driver {
    let d = this.drivers.get(c.id);
    if (!d) {
      const make = this.factories[c.kind];
      if (!make) throw new HttpError(501, `${c.name} isn't available in this version`);
      d = make(c.id);
      this.drivers.set(c.id, d);
    }
    return d;
  }

  private remember(id: string, tools: DriverTool[]) {
    this.tools.set(id, tools);
    try {
      mkdirSync(join(paths().runtime, 'connectors'), { recursive: true, mode: 0o700 });
      writeFileSync(toolsFile(id), JSON.stringify(tools));
    } catch {
      // the cache only speeds up the next start
    }
  }

  private known(id: string): DriverTool[] {
    let t = this.tools.get(id);
    if (!t) {
      try {
        t = JSON.parse(readFileSync(toolsFile(id), 'utf8')) as DriverTool[];
      } catch {
        t = [];
      }
      this.tools.set(id, t);
    }
    return t;
  }

  /** Connect (or reconnect) one connection; returns a sign-in address when one is needed. */
  async connect(id: string): Promise<{ connection: Connection; authUrl?: string }> {
    const c = this.connection(id);
    const driver = this.driver(c);
    this.save({ ...c, status: 'connecting', error: undefined });
    try {
      const { tools, account } = await driver.start();
      this.remember(id, tools);
      const summary: ConnectorTool[] = tools.map((t) => ({
        name: t.name,
        ...(t.title ? { title: t.title } : {}),
        description: t.description.split('\n')[0]?.slice(0, 300) ?? '',
        readOnly: t.readOnly,
        ...(t.destructive ? { destructive: true } : {}),
        ...(t.contained ? { contained: true } : {}),
      }));
      const next: Connection = {
        ...this.connection(id),
        status: 'connected',
        error: undefined,
        tools: summary,
        ...(account && !c.account ? { account } : {}),
      };
      this.save(next, `${c.name} connected (${tools.length} tools)`);
      return { connection: next };
    } catch (err) {
      if (err instanceof NeedsLogin) {
        const next: Connection = { ...this.connection(id), status: 'needs-login', error: undefined };
        this.save(next);
        return { connection: next, ...(err.authUrl ? { authUrl: err.authUrl } : {}) };
      }
      const message = (err as Error).message?.slice(0, 300) || 'could not connect';
      const next: Connection = { ...this.connection(id), status: 'error', error: message };
      this.save(next);
      return { connection: next };
    }
  }

  /** Reconnect everything after a restart (in the background). */
  startAll(): void {
    for (const c of Object.values(this.state.connections)) {
      if (c.id === TELEGRAM_ID || c.kind === 'telegram') continue;
      this.known(c.id);
      void this.connect(c.id).catch(() => undefined);
    }
  }

  private newId(base: string): string {
    const root =
      base
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/^[^a-z]+/, '')
        .slice(0, 13) || 'app';
    let id = root;
    for (let n = 2; this.state.connections[id] || id === TELEGRAM_ID; n++) id = `${root}${n}`;
    return id;
  }

  /** Link something new. Secrets go to the owner-only store; the world gets the rest. */
  async add(
    input: Exclude<AddConnection, { kind: 'telegram' }>,
  ): Promise<{ connection: Connection; authUrl?: string }> {
    if (Object.keys(this.state.connections).length >= 60)
      throw new HttpError(429, 'that is a lot of connections — remove some first');
    let catalogId: string = input.kind;
    let name = 'name' in input ? input.name : undefined;
    let endpoint: string | undefined;
    let secret: object;
    let trusted: boolean | undefined;
    let folders: string[] | undefined;
    let fullAccess: boolean | undefined;
    switch (input.kind) {
      case 'mcp': {
        const entry = catalogEntry(input.catalogId);
        catalogId = entry ? entry.id : 'mcp';
        const url = input.url ?? entry?.url;
        const command = input.command ?? (input.url ? undefined : entry?.command);
        if (command) {
          if (!entry?.command) catalogId = 'mcp_local';
          endpoint = command.split(/\s+/).slice(0, 3).join(' ');
          secret = {
            command,
            ...(input.env ? { env: input.env } : {}),
            ...(input.folders?.length ? { folders: input.folders } : {}),
            ...(input.fullAccess ? { fullAccess: true } : {}),
          } satisfies McpSecret;
          if (input.folders?.length) folders = input.folders;
          if (input.fullAccess) fullAccess = true;
        } else {
          if (!url) throw new HttpError(400, 'give the server address (https://…)');
          const u = new URL(url);
          const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
          if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
            throw new HttpError(400, 'remote servers must use https://');
          }
          // Only the host is shown: some addresses carry a key in the path.
          endpoint = u.host;
          secret = {
            url,
            ...(input.token ? { token: input.token } : {}),
            ...(input.header ? { header: input.header } : {}),
            ...(input.clientId
              ? {
                  client: {
                    client_id: input.clientId,
                    ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
                  },
                }
              : {}),
          } satisfies McpSecret;
        }
        name ??= entry?.name ?? endpoint ?? 'MCP server';
        if (entry?.ownData) trusted = true;
        break;
      }
      case 'email': {
        name ??= input.address;
        endpoint = input.imapHost ?? input.address.split('@')[1];
        secret = input;
        break;
      }
      case 'calendar': {
        name ??= 'Calendar';
        endpoint = new URL(input.url).host;
        secret = input;
        break;
      }
      case 'composio': {
        if (Object.values(this.state.connections).some((c) => c.kind === 'composio'))
          throw new HttpError(409, 'Composio is already connected. Remove it first to use another key.');
        // A key Composio does not accept is said now, not as a broken connection later.
        await checkComposioKey(input.apiKey);
        name = 'Composio';
        endpoint = 'composio.dev';
        secret = { apiKey: input.apiKey, userId: newComposioUser() } satisfies ComposioSecret;
        break;
      }
      case 'shopify': {
        const shop = shopDomain(input.shop);
        if (!shop) throw new HttpError(400, "give the store's address, e.g. mystore.myshopify.com");
        name ??= 'Shopify';
        endpoint = shop;
        secret = { shop, clientId: input.clientId, clientSecret: input.clientSecret } satisfies ShopifySecret;
        break;
      }
    }
    const id = this.newId(catalogId === 'mcp' || catalogId === 'mcp_local' ? (name ?? 'mcp') : catalogId);
    writeSecret(id, secret);
    const now = Date.now();
    const connection: Connection = {
      id,
      catalogId,
      name: (name ?? id).slice(0, 40),
      kind: input.kind,
      status: 'connecting',
      ...(endpoint ? { endpoint } : {}),
      ...(input.kind === 'email' ? { account: input.address } : {}),
      ...(trusted ? { trusted } : {}),
      ...(folders ? { folders } : {}),
      ...(fullAccess ? { fullAccess } : {}),
      tools: [],
      createdAt: now,
      updatedAt: now,
    };
    this.save(connection, `Connecting ${connection.name}…`);
    const res = await this.connect(id);
    if (res.connection.status === 'error' && input.kind !== 'mcp') {
      // A wrong password shouldn't leave a broken entry behind.
      const error = res.connection.error;
      this.remove(id);
      throw new HttpError(400, error ?? 'could not connect');
    }
    return res;
  }

  /** The browser came back from a sign-in page (?code&state&iss). */
  async finishSignIn(params: URLSearchParams): Promise<Connection> {
    const state = params.get('state');
    if (!state) throw new HttpError(400, 'missing state');
    const waiting = Object.values(this.state.connections).find(
      (c) => c.kind === 'mcp' && readSecret<McpSecret>(c.id)?.oauth?.state === state,
    );
    if (!waiting)
      throw new HttpError(
        400,
        'This sign-in is unknown or already used — start it again from Offivelle Bots.',
      );
    if (params.get('error')) {
      const why = params.get('error_description') ?? params.get('error') ?? 'declined';
      this.save({ ...waiting, status: 'needs-login', error: `Sign-in failed: ${why}`.slice(0, 300) });
      throw new HttpError(400, `Sign-in failed: ${why}`);
    }
    const driver = this.driver(waiting);
    if (!(driver instanceof McpDriver)) throw new HttpError(400, 'not a sign-in connection');
    try {
      const { tools, account } = await driver.finishSignIn(params);
      this.remember(waiting.id, tools);
      const next: Connection = {
        ...this.connection(waiting.id),
        status: 'connected',
        error: undefined,
        tools: tools.map((t) => ({
          name: t.name,
          ...(t.title ? { title: t.title } : {}),
          description: t.description.split('\n')[0]?.slice(0, 300) ?? '',
          readOnly: t.readOnly,
          ...(t.destructive ? { destructive: true } : {}),
          ...(t.contained ? { contained: true } : {}),
        })),
        ...(account ? { account } : {}),
      };
      this.save(next, `${next.name} connected (${tools.length} tools)`);
      return next;
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      this.save({ ...this.connection(waiting.id), status: 'error', error: message });
      throw new HttpError(400, message);
    }
  }

  update(id: string, patch: UpdateConnection): Connection {
    const c = this.connection(id);
    const next: Connection = { ...c };
    if (patch.name) next.name = patch.name;
    if (patch.trusted !== undefined) next.trusted = patch.trusted;
    if (patch.agents !== undefined) {
      if (patch.agents === null) delete next.agents;
      else next.agents = patch.agents.filter((a) => this.state.agents[a]);
    }
    if (patch.brains !== undefined) {
      if (patch.brains === null) delete next.brains;
      else next.brains = [...new Set(patch.brains)];
    }
    if (patch.access) {
      const names = new Set(this.known(id).map((t) => t.name));
      next.access = {
        ...(c.access ?? {}),
        ...Object.fromEntries(Object.entries(patch.access).filter(([k]) => names.has(k))),
      };
    }
    this.save(next);
    return next;
  }

  /** Let one tool run without asking from now on (the owner's "Always allow"). */
  allowAlways(id: string, tool: string): void {
    const c = this.state.connections[id];
    if (!c) return;
    this.save(
      { ...c, access: { ...(c.access ?? {}), [tool]: 'auto' } },
      `${c.name}: ${tool} runs without asking now`,
    );
  }

  remove(id: string): void {
    const c = this.connection(id);
    const d = this.drivers.get(id);
    this.drivers.delete(id);
    this.tools.delete(id);
    void d?.close();
    removeSecret(id);
    rmSync(toolsFile(id), { force: true });
    unpublishConnection(this.log, this.hub, id, `${c.name} disconnected`);
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.drivers.values()].map((d) => d.close().catch(() => undefined)));
  }

  // ── For agents ────────────────────────────────────────────────────────────

  private usable(agentId: string): Connection[] {
    const brain = this.state.agents[agentId]?.provider;
    return Object.values(this.state.connections).filter(
      (c) =>
        c.kind !== 'telegram' &&
        c.status === 'connected' &&
        (!c.agents || c.agents.includes(agentId)) &&
        // The owner can keep an app to some brains (e.g. not local models).
        (!c.brains || c.brains.some((b) => b === brain)),
    );
  }

  /** The connector tools this agent may call (switched-off tools are left out). */
  toolsFor(agentId: string): AgentTool[] {
    const out: AgentTool[] = [];
    for (const c of this.usable(agentId)) {
      for (const t of this.known(c.id)) {
        const access = c.access?.[t.name] ?? defaultAccess(t);
        if (access === 'off') continue;
        const ask = access === 'ask';
        out.push({
          name: agentToolName(c.id, t.name),
          description: `[${c.name}] ${t.description}${
            ask
              ? "\n(Needs the owner's OK. If they don't answer within a minute, you get the result later as a message — don't call it again.)"
              : ''
          }`,
          inputSchema: t.inputSchema,
          annotations: {
            ...(t.title ? { title: `${c.name}: ${t.title}` } : {}),
            readOnlyHint: t.readOnly,
            destructiveHint: !!t.destructive,
            openWorldHint: true,
          },
        });
      }
    }
    return out;
  }

  owns(name: string): boolean {
    return name.includes(SEP);
  }

  /** What this one call really is (see Driver.refine): the tool as declared, unless its driver knows better. */
  refine(connectionId: string, tool: DriverTool, args: Record<string, unknown>): DriverTool {
    const c = this.state.connections[connectionId];
    if (!c) return tool;
    try {
      return this.driver(c).refine?.(tool, args) ?? tool;
    } catch {
      return tool;
    }
  }

  /** Which connection and tool a name an agent called stands for, and how it may run. */
  resolve(agentId: string, name: string): Resolved {
    for (const c of this.usable(agentId)) {
      if (!name.startsWith(`${c.id}${SEP}`)) continue;
      const tool = this.known(c.id).find((t) => agentToolName(c.id, t.name) === name);
      if (!tool) break;
      const access = c.access?.[tool.name] ?? defaultAccess(tool);
      if (access === 'off') throw new HttpError(403, `the owner switched ${c.name}: ${tool.name} off`);
      return { connection: c, tool, access };
    }
    throw new HttpError(
      403,
      `${name} isn't one of your tools (the connection may be off or not shared with you)`,
    );
  }

  /** Run a tool on the service (after the checks in Office). Reconnects once if the link dropped. */
  async execute(connectionId: string, tool: string, args: Record<string, unknown>): Promise<CallResult> {
    const c = this.connection(connectionId);
    if (c.status !== 'connected')
      throw new HttpError(
        503,
        `${c.name} isn't connected right now — the owner can reconnect it in Connectors`,
      );
    const driver = this.driver(c);
    try {
      return await driver.call(tool, args);
    } catch (first) {
      const again = await this.connect(connectionId).catch(() => undefined);
      if (again?.connection.status !== 'connected') {
        throw new HttpError(
          502,
          `${c.name}: ${(first as Error).message?.slice(0, 200) || 'the call failed'}`,
        );
      }
      try {
        return await driver.call(tool, args);
      } catch (err) {
        throw new HttpError(502, `${c.name}: ${(err as Error).message?.slice(0, 200) || 'the call failed'}`);
      }
    }
  }
}
