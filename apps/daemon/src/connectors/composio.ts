import { randomBytes } from 'node:crypto';
import { HttpError } from '../company.ts';
import { type CallResult, type Driver, type DriverTool, NeedsLogin } from './driver.ts';
import { McpDriver, type McpSecret } from './mcp-driver.ts';
import { patchSecret, readSecret } from './store.ts';

/**
 * Composio: hundreds of apps (Gmail, Calendar, Slack, Notion, GitHub…) through one service the
 * owner has their own free account with. The owner pastes their Composio key once; signing in
 * to each app happens on Composio's pages, and Composio keeps those sign-ins.
 *
 * How it is used here (their documented REST API v3.1 and MCP endpoint):
 * - one session per install (`POST /tool_router/session`), which gives an MCP address;
 * - agents get three of its tools: find the right action, read its details, do actions;
 * - the owner connects apps from the Apps panel (`POST /tool_router/session/<id>/link` gives
 *   the sign-in page), never an agent.
 *
 * What the owner should know, and is told on the screen: everything agents send to and read
 * from these apps passes through Composio's servers.
 *
 * Every "do actions" call still passes Offivelle Bots' own checks: a call that only reads runs
 * by itself, anything else asks the owner first with the actions named.
 */

export interface ComposioSecret extends McpSecret {
  apiKey: string;
  /** A random name for this install on Composio's side (nothing about the owner). */
  userId: string;
  sessionId?: string;
}

const base = () => (process.env.OFFIVELLE_COMPOSIO_URL ?? 'https://backend.composio.dev').replace(/\/+$/, '');

/**
 * Composio Connect, Composio's way for people with their own account ("Composio for you",
 * docs.composio.dev/docs/composio-connect, checked 2026-11-30): one MCP address, and the key the
 * dashboard shows under Settings → Sessions & API Key (it starts with ck_), sent in its own
 * header. A free account opens there, so this is the key most people copy. The developer's
 * project key (Settings → Project Settings → API Keys) works too, through a session of its own.
 */
const CONNECT_URL = () => process.env.OFFIVELLE_COMPOSIO_CONNECT_URL ?? 'https://connect.composio.dev/mcp';
export const isConnectKey = (key: string) => key.trim().startsWith('ck_');
const API = '/api/v3.1';

/** One call to Composio's REST API with the owner's key. Errors come back in the owner's words. */
async function rest<T>(key: string, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base()}${API}${path}`, {
      method,
      headers: { 'x-api-key': key, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new HttpError(
      502,
      'Composio can’t be reached right now. Check your internet connection and try again.',
    );
  }
  if (res.status === 401 || res.status === 403)
    throw new HttpError(
      // 400, not 401: to the app's own screens a 401 means "you are not signed in to Offivelle".
      400,
      // Composio has four kinds of key; only a project API key works here (checked 2026-11-30:
      // docs.composio.dev/reference/authenticating-to-composio). A personal one starts with uak_.
      key.trim().startsWith('uak_')
        ? 'That is a Composio key for its command line (it starts with uak_). Offivelle needs the key from Settings → Sessions & API Key (it starts with ck_).'
        : 'Composio did not accept this key. Copy it again from Settings → Sessions & API Key (it starts with ck_).',
    );
  if (res.status === 429)
    throw new HttpError(
      429,
      'Composio says this account has used up its allowance for now. Try again later.',
    );
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!res.ok) {
    let why = '';
    try {
      const parsed = JSON.parse(text) as { message?: unknown; error?: { message?: unknown } | string };
      const m = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? parsed.message);
      why = typeof m === 'string' ? m.slice(0, 200) : '';
    } catch {
      why = '';
    }
    throw new HttpError(
      res.status === 404 ? 404 : 502,
      why ? `Composio: ${why}` : `Composio answered with an error (${res.status}).`,
    );
  }
  try {
    return (text ? JSON.parse(text) : undefined) as T;
  } catch {
    throw new HttpError(502, 'Composio sent an answer that can’t be read.');
  }
}

/** The tools of the session agents never get: running code elsewhere, raw requests, and managing sign-ins. */
const HIDDEN = new Set([
  'COMPOSIO_REMOTE_BASH_TOOL',
  'COMPOSIO_REMOTE_WORKBENCH',
  'COMPOSIO_PROXY_EXECUTE',
  'COMPOSIO_MANAGE_CONNECTIONS',
  // Composio Connect's own extras (seen on a real account, 2026-11-30): writing to Composio
  // itself, which no bot should do for the owner.
  'COMPOSIO_SUBMIT_FEEDBACK',
  'COMPOSIO_MANAGE_SKILL',
]);
/** Only looking: run without asking. COMPOSIO_USE_SKILL can act, so it asks like any change. */
const READS = new Set([
  'COMPOSIO_SEARCH_TOOLS',
  'COMPOSIO_GET_TOOL_SCHEMAS',
  'COMPOSIO_SEARCH_SKILLS',
  'COMPOSIO_WAIT_FOR_CONNECTIONS',
]);

/** Words in an action's name that mean it only looks, and words that mean it changes or sends something. */
const LOOKS =
  /^(GET|LIST|FETCH|SEARCH|FIND|READ|RETRIEVE|QUERY|CHECK|COUNT|VIEW|DESCRIBE|LOOKUP|SHOW|EXPORT|DOWNLOAD)$/;
const CHANGES =
  /^(SEND|SENDS|CREATE|CREATES|UPDATE|UPDATES|DELETE|DELETES|REMOVE|POST|PUT|PATCH|ADD|ADDS|SET|WRITE|REPLY|FORWARD|MOVE|TRASH|ARCHIVE|INVITE|PUBLISH|MERGE|CLOSE|OPEN|UPLOAD|SHARE|PAY|CHARGE|REFUND|CANCEL|EXECUTE|RUN|INSERT|MODIFY|REPLACE|RENAME|STAR|FOLLOW|SUBSCRIBE|BOOK|SCHEDULE|ASSIGN|COMMENT|LIKE|REACT|DRAFT|IMPORT|TRIGGER|START|STOP|ENABLE|DISABLE|APPROVE|REJECT|ACCEPT|DECLINE)$/;

/** Whether an action only reads, judged by its name (`GMAIL_FETCH_EMAILS` reads, `GMAIL_SEND_EMAIL` does not). Unsure means no. */
export function onlyReads(slug: string): boolean {
  const words = slug.toUpperCase().split('_').slice(1);
  if (words.length === 0 || words.some((w) => CHANGES.test(w))) return false;
  return LOOKS.test(words[0] as string);
}

/** `GMAIL_SEND_EMAIL` → "Gmail: send email". */
export function actionWords(slug: string): string {
  const [app = '', ...rest] = slug.split('_');
  const name = app.charAt(0).toUpperCase() + app.slice(1).toLowerCase();
  return rest.length ? `${name}: ${rest.join(' ').toLowerCase()}` : name;
}

/**
 * What one call really is. "Do actions" is a single tool on Composio's side, whatever it does:
 * here it becomes a read (runs by itself) when every action in it only reads, and otherwise a
 * change the owner is asked about, named by its actions.
 */
export function refineCall(tool: DriverTool, args: Record<string, unknown>): DriverTool {
  if (tool.name !== 'COMPOSIO_MULTI_EXECUTE_TOOL') return tool;
  const actions = (Array.isArray(args.tools) ? args.tools : [])
    .map((t) => String((t as { tool_slug?: unknown })?.tool_slug ?? ''))
    .filter(Boolean);
  if (actions.length === 0) return { ...tool, readOnly: false };
  const reads = actions.every(onlyReads);
  const named =
    actions.slice(0, 4).map(actionWords).join('; ') +
    (actions.length > 4 ? ` and ${actions.length - 4} more` : '');
  return {
    ...tool,
    title: named,
    readOnly: reads,
    ...(reads
      ? { destructive: false }
      : {
          destructive: actions.some((a) =>
            /_(DELETE|DELETES|REMOVE|TRASH|CANCEL|REFUND|PAY|CHARGE)(_|$)/i.test(a),
          ),
        }),
  };
}

/** The address Composio gave for the session must be Composio's own (or the stand-in's, in tests). */
function ownAddress(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.host === new URL(base()).host) return true;
    return u.protocol === 'https:' && (u.hostname === 'composio.dev' || u.hostname.endsWith('.composio.dev'));
  } catch {
    return false;
  }
}

export class ComposioDriver implements Driver {
  private readonly mcp: McpDriver;

  constructor(private readonly id: string) {
    this.mcp = new McpDriver(id);
  }

  private get secret(): ComposioSecret {
    const s = readSecret<ComposioSecret>(this.id);
    if (!s?.apiKey) throw new NeedsLogin();
    return s;
  }

  /** The install's session on Composio's side (made once, then reused: sessions don't run out). */
  private async session(): Promise<ComposioSecret> {
    const s = this.secret;
    if (s.sessionId && s.url) return s;
    if (isConnectKey(s.apiKey))
      return patchSecret<ComposioSecret>(this.id, {
        sessionId: 'connect',
        url: CONNECT_URL(),
        token: s.apiKey.trim(),
        header: 'x-consumer-api-key',
      });
    const made = await rest<{ session_id?: string; mcp?: { url?: string } }>(
      s.apiKey,
      'POST',
      '/tool_router/session',
      {
        user_id: s.userId,
        // No remote computer for agents: their work stays in their own folders here.
        workbench: { enable: false },
      },
    );
    if (!made.session_id || !made.mcp?.url || !ownAddress(made.mcp.url))
      throw new HttpError(502, 'Composio did not give a usable session.');
    // The MCP side of the same session takes the same key, in the same header.
    return patchSecret<ComposioSecret>(this.id, {
      sessionId: made.session_id,
      url: made.mcp.url,
      token: s.apiKey,
      header: 'x-api-key',
    });
  }

  async start(): Promise<{ tools: DriverTool[]; account?: string }> {
    await this.session();
    const { tools } = await this.mcp.start();
    return {
      tools: tools
        .filter((t) => !HIDDEN.has(t.name))
        .map((t) =>
          READS.has(t.name)
            ? {
                ...t,
                readOnly: true,
                destructive: false,
                description: `${t.description}\n(If an app is not connected yet, tell the owner to connect it ${
                  isConnectKey(this.secret.apiKey)
                    ? 'in their Composio account (dashboard.composio.dev)'
                    : 'in Apps & connectors → Composio'
                }. You cannot connect apps yourself.)`,
              }
            : t,
        ),
    };
  }

  async call(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    if (HIDDEN.has(tool)) return { text: 'That tool is not available here.', isError: true };
    return this.mcp.call(tool, args);
  }

  close(): Promise<void> {
    return this.mcp.close();
  }

  refine(tool: DriverTool, args: Record<string, unknown>): DriverTool {
    return refineCall(tool, args);
  }
}

/** A new, random name for this install on Composio's side. */
export const newComposioUser = () => `offivelle-${randomBytes(9).toString('hex')}`;

/** Checks a key by the cheapest documented call (the list of apps answers 401 for a bad key). */
export async function checkComposioKey(apiKey: string): Promise<void> {
  if (!isConnectKey(apiKey)) {
    await rest(apiKey, 'GET', '/toolkits?limit=1');
    return;
  }
  // A Connect key: the MCP address answers a greeting only with a good key.
  let res: Response;
  try {
    res = await fetch(CONNECT_URL(), {
      method: 'POST',
      headers: {
        'x-consumer-api-key': apiKey.trim(),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'offivelle', version: '1' },
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new HttpError(
      502,
      'Composio can’t be reached right now. Check your internet connection and try again.',
    );
  }
  await res.body?.cancel().catch(() => undefined);
  if (res.status === 401 || res.status === 403)
    throw new HttpError(
      400,
      'Composio did not accept this key. Copy it again: in Composio open Settings → Sessions & API Key and press Copy.',
    );
  if (!res.ok) throw new HttpError(502, `Composio answered with an error (${res.status}).`);
}

export interface ComposioApp {
  slug: string;
  name: string;
  about?: string;
  logo?: string;
  categories: string[];
  /** Works without signing in. */
  noSignIn: boolean;
  /** The owner's sign-in to it, if any: its id on Composio's side and whether it is working. */
  account?: { id: string; working: boolean };
}

/** The apps Composio offers (most used first), each with the owner's sign-in to it if there is one. */
export async function composioApps(
  id: string,
  opts: { search?: string; cursor?: string } = {},
): Promise<{ apps: ComposioApp[]; next?: string; connect?: boolean }> {
  const s = readSecret<ComposioSecret>(id);
  if (!s?.apiKey) throw new HttpError(409, 'Connect Composio first (paste your key).');
  // With a Connect key the apps are chosen in the owner's Composio account itself.
  if (isConnectKey(s.apiKey)) return { apps: [], connect: true };
  const q = new URLSearchParams({ sort_by: 'usage', limit: '60' });
  if (opts.search?.trim()) q.set('search', opts.search.trim().slice(0, 60));
  if (opts.cursor) q.set('cursor', opts.cursor.slice(0, 400));
  const [list, accounts] = await Promise.all([
    rest<{
      items?: Array<{
        slug?: string;
        name?: string;
        no_auth?: boolean;
        deprecated?: boolean;
        meta?: { logo?: string; description?: string; categories?: Array<{ name?: string } | string> };
      }>;
      next_cursor?: string | null;
    }>(s.apiKey, 'GET', `/toolkits?${q}`),
    rest<{
      items?: Array<{ id?: string; status?: string; is_disabled?: boolean; toolkit?: { slug?: string } }>;
    }>(s.apiKey, 'GET', `/connected_accounts?${new URLSearchParams({ user_ids: s.userId, limit: '200' })}`),
  ]);
  const mine = new Map<string, { id: string; working: boolean }>();
  for (const a of accounts.items ?? []) {
    if (!a.id || !a.toolkit?.slug) continue;
    const working = a.status === 'ACTIVE' && !a.is_disabled;
    // A working sign-in wins over one that was started and never finished.
    if (!mine.has(a.toolkit.slug) || working) mine.set(a.toolkit.slug, { id: a.id, working });
  }
  const apps: ComposioApp[] = [];
  for (const t of list.items ?? []) {
    if (!t.slug || t.deprecated) continue;
    const logo =
      typeof t.meta?.logo === 'string' && t.meta.logo.startsWith('https://') ? t.meta.logo : undefined;
    const account = mine.get(t.slug);
    apps.push({
      slug: t.slug.slice(0, 80),
      name: (t.name ?? t.slug).slice(0, 80),
      ...(t.meta?.description ? { about: t.meta.description.replace(/\s+/g, ' ').slice(0, 240) } : {}),
      ...(logo ? { logo } : {}),
      categories: (t.meta?.categories ?? [])
        .map((c) => (typeof c === 'string' ? c : (c.name ?? '')))
        .filter(Boolean)
        .slice(0, 4),
      noSignIn: t.no_auth === true,
      ...(account ? { account } : {}),
    });
  }
  return { apps, ...(list.next_cursor ? { next: list.next_cursor } : {}) };
}

/** The page where the owner signs in to one app (on Composio's site). */
export async function composioSignInLink(id: string, slug: string): Promise<{ url: string }> {
  const s = readSecret<ComposioSecret>(id);
  if (!s?.apiKey || !s.sessionId) throw new HttpError(409, 'Connect Composio first (paste your key).');
  if (!/^[a-z0-9_-]{1,80}$/i.test(slug)) throw new HttpError(400, 'No such app.');
  const made = await rest<{ redirect_url?: string }>(
    s.apiKey,
    'POST',
    `/tool_router/session/${encodeURIComponent(s.sessionId)}/link`,
    { toolkit: slug },
  );
  let ok = false;
  try {
    ok =
      new URL(made.redirect_url ?? '').protocol === 'https:' ||
      new URL(made.redirect_url ?? '').host === new URL(base()).host;
  } catch {
    ok = false;
  }
  if (!made.redirect_url || !ok)
    throw new HttpError(502, 'Composio did not give a sign-in page for this app.');
  return { url: made.redirect_url };
}

/** Takes the owner's sign-in to one app away again (on Composio's side). */
export async function composioSignOut(id: string, accountId: string): Promise<void> {
  const s = readSecret<ComposioSecret>(id);
  if (!s?.apiKey) throw new HttpError(409, 'Connect Composio first (paste your key).');
  if (!/^[\w-]{1,80}$/.test(accountId)) throw new HttpError(400, 'No such sign-in.');
  await rest(s.apiKey, 'DELETE', `/connected_accounts/${encodeURIComponent(accountId)}`);
}
