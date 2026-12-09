import { z } from 'zod';

/**
 * Connectors: outside services the owner links once (email, calendar, Notion, GitHub, any MCP
 * server…) so agents can use them. Secrets stay in the daemon; the world only knows what is
 * connected, which tools it has, and who may use them.
 */

/** How a tool may be used: runs on its own, waits for the owner's OK, or is switched off. */
export const TOOL_ACCESS = ['auto', 'ask', 'off'] as const;
export type ToolAccess = (typeof TOOL_ACCESS)[number];

export const CONNECTION_KINDS = ['mcp', 'email', 'calendar', 'telegram', 'shopify', 'composio'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export const ConnectorTool = z.object({
  name: z.string(),
  title: z.string().optional(),
  /** First lines of the tool's description. */
  description: z.string(),
  /** Only reads (by the service's own label, or ours for built-in connectors). */
  readOnly: z.boolean(),
  /** May delete or overwrite things. */
  destructive: z.boolean().optional(),
  /** Changes only the owner's own account and reaches no one else (e.g. saving a draft). */
  contained: z.boolean().optional(),
});
export type ConnectorTool = z.infer<typeof ConnectorTool>;

export const Connection = z.object({
  /** Short id; agents see its tools as `<id>__<tool>`. */
  id: z.string().regex(/^[a-z][a-z0-9_]{0,15}$/),
  /** The catalog entry it came from ("notion", "email", "mcp" for a custom server…). */
  catalogId: z.string(),
  name: z.string(),
  kind: z.enum(CONNECTION_KINDS),
  status: z.enum(['connected', 'connecting', 'needs-login', 'error']),
  error: z.string().optional(),
  /** Which account, for the owner's eyes ("sam@…", "Acme workspace"). */
  account: z.string().optional(),
  /** Where it lives (MCP server address or program), shown in settings. */
  endpoint: z.string().optional(),
  /** A local program: the folders it may change (it runs in a box), or full access (owner's choice). */
  folders: z.array(z.string()).optional(),
  fullAccess: z.boolean().optional(),
  /** Agents that may use it; absent = every agent. */
  agents: z.array(z.string()).optional(),
  /** Which brains may use it (the agent's own brain); absent = all of them. */
  brains: z.array(z.enum(['claude', 'codex', 'ollama'])).optional(),
  /**
   * The owner's own data (only they write it): reading it doesn't make a run cautious.
   * Default: outside content, never trusted.
   */
  trusted: z.boolean().optional(),
  tools: z.array(ConnectorTool),
  /** The owner's choice per tool; absent = read-only tools run, others ask. */
  access: z.record(z.string(), z.enum(TOOL_ACCESS)).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Connection = z.infer<typeof Connection>;

/** The access a tool has when the owner hasn't chosen. */
export function defaultAccess(tool: ConnectorTool): ToolAccess {
  return tool.readOnly || tool.contained ? 'auto' : 'ask';
}

/** An agent's request to use a connector tool that waits for the owner (Approval.kind "action"). */
export const ActionRequest = z.object({
  connectionId: z.string(),
  connector: z.string(),
  tool: z.string(),
  toolTitle: z.string().optional(),
  /** Exactly what will be sent; the owner may edit text fields before approving. */
  args: z.record(z.string(), z.unknown()),
  /** The run had read outside content first. */
  afterOutside: z.boolean().optional(),
  /** Why the owner should look closely (suspicious content read before, a key in the text…). */
  warnings: z.array(z.string()).optional(),
  destructive: z.boolean().optional(),
});
export type ActionRequest = z.infer<typeof ActionRequest>;

/** PATCH /v1/connectors/:id — the owner's settings for one connection. */
export const UpdateConnection = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  agents: z.array(z.string()).max(200).nullable().optional(),
  /** null = every brain again. */
  brains: z
    .array(z.enum(['claude', 'codex', 'ollama']))
    .max(3)
    .nullable()
    .optional(),
  trusted: z.boolean().optional(),
  access: z.record(z.string(), z.enum(TOOL_ACCESS)).optional(),
});
export type UpdateConnection = z.infer<typeof UpdateConnection>;

/** POST /v1/connectors — link something. Secret fields go to the daemon once and never come back. */
export const AddConnection = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mcp'),
    /** Catalog entry, or "mcp" for a custom server. */
    catalogId: z.string().max(40).default('mcp'),
    name: z.string().trim().min(1).max(40).optional(),
    /** Remote server (https://…/mcp). */
    url: z.string().url().max(500).optional(),
    /** Or a program on this Mac (stdio), e.g. "npx -y @modelcontextprotocol/server-filesystem ~/Docs". */
    command: z.string().trim().max(1000).optional(),
    /** Extra environment for a local program (KEY=value); kept secret. */
    env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string().max(4000)).optional(),
    /** A local program runs in a box; these folders (absolute paths) are the only ones it may change. */
    folders: z.array(z.string().startsWith('/').max(500)).max(10).optional(),
    /** Run a local program with the owner's full rights, outside the box (the owner's explicit choice). */
    fullAccess: z.boolean().optional(),
    /** A static key instead of sign-in: sent as "Authorization: Bearer …" or the named header. */
    token: z.string().max(4000).optional(),
    header: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,60}$/)
      .optional(),
    /**
     * Sign-in with the owner's own app (for services that don't let apps register themselves:
     * Google, Slack, HubSpot…). Its redirect address must be Offivelle Bots' callback.
     */
    clientId: z.string().max(400).optional(),
    clientSecret: z.string().max(400).optional(),
  }),
  z.object({
    kind: z.literal('email'),
    name: z.string().trim().min(1).max(40).optional(),
    address: z.string().email(),
    /** App password (never the main password, when the provider offers app passwords). */
    password: z.string().min(1).max(500),
    imapHost: z.string().max(200).optional(),
    imapPort: z.number().int().min(1).max(65535).optional(),
    smtpHost: z.string().max(200).optional(),
    smtpPort: z.number().int().min(1).max(65535).optional(),
    username: z.string().max(200).optional(),
  }),
  z.object({
    kind: z.literal('calendar'),
    name: z.string().trim().min(1).max(40).optional(),
    /** CalDAV address (iCloud, Fastmail, Nextcloud…), or a provider id to fill it in. */
    url: z.string().url().max(500),
    username: z.string().min(1).max(200),
    password: z.string().min(1).max(500),
  }),
  z.object({
    kind: z.literal('shopify'),
    name: z.string().trim().min(1).max(40).optional(),
    /** The store (mystore.myshopify.com, or just "mystore"). */
    shop: z.string().trim().min(1).max(200),
    /** From the store's own app in Shopify's Dev Dashboard (Settings). */
    clientId: z.string().trim().min(8).max(200),
    clientSecret: z.string().trim().min(8).max(400),
  }),
  z.object({
    kind: z.literal('composio'),
    /** The owner's own Composio key (Composio → Settings → API keys). Kept in the owner-only store. */
    apiKey: z.string().trim().min(10).max(400),
  }),
  z.object({
    kind: z.literal('telegram'),
    /** From @BotFather. */
    token: z
      .string()
      .regex(/^\d{5,16}:[A-Za-z0-9_-]{30,64}$/, 'that does not look like a bot token from BotFather'),
  }),
]);
export type AddConnection = z.infer<typeof AddConnection>;

/** One entry of the connector catalog (what the owner can link). */
export interface CatalogConnector {
  id: string;
  name: string;
  category: string;
  /** One line: what agents can do with it. */
  blurb: string;
  kind: ConnectionKind;
  /** Remote MCP address (vendor-hosted). */
  url?: string;
  /** Or a well-known program run on this Mac (stdio), pinned to a version. */
  command?: string;
  /** How linking works: sign in in the browser, paste a key, fill a form, or nothing. */
  auth: 'oauth' | 'token' | 'form' | 'none';
  /** Where to create a key / learn more. */
  help?: string;
  /** For token auth: what the key is called and the header it goes in. */
  tokenLabel?: string;
  header?: string;
  /** Content is usually the owner's own (suggest "trusted"). */
  ownData?: boolean;
  /** Some vendors only allow pre-approved apps; shown as a note. */
  note?: string;
  /** Signing in needs the owner's own app (Client ID and secret); `help` shows how to make it. */
  ownApp?: boolean;
}
