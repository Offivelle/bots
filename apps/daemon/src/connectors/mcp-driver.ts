import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  Client,
  type OAuthClientInformationContext,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  SSEClientTransport,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { appVersion, DAEMON_PORT, paths } from '@offivelle/runtime';
import { boxArgv, noBoxReason } from '../automations/sandbox.ts';
import { splitCommands } from '../policy.ts';
import {
  type CallResult,
  type Driver,
  type DriverTool,
  NeedsLogin,
  shortDescription,
  type ToolImage,
} from './driver.ts';
import { patchSecret, readSecret } from './store.ts';

/** What Offivelle Bots keeps (owner-only, on this Mac) for one MCP server. */
export interface McpSecret {
  url?: string;
  command?: string;
  env?: Record<string, string>;
  /** Folders a local program may change (it runs in a box otherwise). */
  folders?: string[];
  /** The owner chose to run this program with their full rights, outside the box. */
  fullAccess?: boolean;
  /** A static key, sent as `Authorization: Bearer …` or in `header`. */
  token?: string;
  header?: string;
  /** The owner's own registered app, used instead of self-registration. */
  client?: { client_id: string; client_secret?: string };
  /** Sign-in state, per authorization server (spec: credentials are bound to one issuer). */
  oauth?: {
    clients?: Record<string, StoredOAuthClientInformation>;
    tokens?: Record<string, StoredOAuthTokens>;
    verifier?: string;
    state?: string;
  };
}

export const OAUTH_CALLBACK_PATH = '/v1/connectors/oauth/callback';
export const oauthRedirectUrl = () => `http://127.0.0.1:${DAEMON_PORT}${OAUTH_CALLBACK_PATH}`;
const VERSION = appVersion();
const CALL_TIMEOUT_MS = 120_000;

/** Sign-in to a remote MCP server as a local app (OAuth 2.1 + PKCE, loopback redirect). */
class SignIn implements OAuthClientProvider {
  authUrl?: URL;
  /** Set when the project publishes a Client ID Metadata Document (preferred by the 2026 spec). */
  clientMetadataUrl = process.env.OFFIVELLE_OAUTH_CLIENT_ID_URL || undefined;

  constructor(private readonly id: string) {}

  private get secret(): McpSecret {
    return readSecret<McpSecret>(this.id) ?? {};
  }

  private saveOAuth(patch: NonNullable<McpSecret['oauth']>) {
    patchSecret<McpSecret>(this.id, { oauth: { ...(this.secret.oauth ?? {}), ...patch } });
  }

  get redirectUrl() {
    return oauthRedirectUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Offivelle Bots',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: this.secret.client?.client_secret ? 'client_secret_post' : 'none',
      application_type: 'native',
      software_id: 'offivelle',
      software_version: VERSION,
    };
  }

  /** A fresh, unguessable state per sign-in; the callback must bring it back. */
  state() {
    const state = randomBytes(18).toString('base64url');
    this.saveOAuth({ state });
    return state;
  }

  clientInformation(ctx?: OAuthClientInformationContext) {
    const own = this.secret.client;
    if (own) return own;
    return this.secret.oauth?.clients?.[ctx?.issuer ?? 'default'];
  }

  saveClientInformation(info: StoredOAuthClientInformation, ctx?: OAuthClientInformationContext) {
    this.saveOAuth({ clients: { ...(this.secret.oauth?.clients ?? {}), [ctx?.issuer ?? 'default']: info } });
  }

  tokens(ctx?: OAuthClientInformationContext) {
    const all = this.secret.oauth?.tokens ?? {};
    return ctx?.issuer ? all[ctx.issuer] : Object.values(all)[0];
  }

  saveTokens(tokens: StoredOAuthTokens, ctx?: OAuthClientInformationContext) {
    this.saveOAuth({ tokens: { ...(this.secret.oauth?.tokens ?? {}), [ctx?.issuer ?? 'default']: tokens } });
  }

  redirectToAuthorization(url: URL) {
    // The owner's browser opens it (from the Connectors panel); nothing opens by itself.
    this.authUrl = url;
  }

  saveCodeVerifier(verifier: string) {
    this.saveOAuth({ verifier });
  }

  codeVerifier() {
    const v = this.secret.oauth?.verifier;
    if (!v) throw new Error('no sign-in in progress');
    return v;
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    const o = this.secret.oauth ?? {};
    if (scope === 'all') {
      patchSecret<McpSecret>(this.id, { oauth: {} });
      return;
    }
    if (scope === 'client') this.saveOAuth({ ...o, clients: {} });
    if (scope === 'tokens') this.saveOAuth({ ...o, tokens: {} });
    if (scope === 'verifier') this.saveOAuth({ ...o, verifier: undefined });
  }
}

/** Pictures an agent's brain can look at: the usual kinds, a few at most, none of them huge. */
const PICTURE = /^image\/(png|jpeg|webp|gif)$/;
export const MAX_PICTURES = 4;
const MAX_PICTURE_CHARS = 2_800_000; // about 2 MB once decoded

/** Text an agent can read from an MCP tool result (text, links, structured data). */
export function resultText(result: Parameters<typeof readResult>[0]): string {
  return readResult(result).text;
}

/**
 * What an agent gets from an MCP tool result: its text, and its pictures as pictures (the text
 * says where each one belongs). A picture that is too big, of an unusual kind, or one too many
 * is named in the text instead.
 */
export function readResult(result: {
  content?: Array<Record<string, unknown>>;
  structuredContent?: unknown;
  isError?: boolean;
}): { text: string; images: ToolImage[] } {
  const parts: string[] = [];
  const images: ToolImage[] = [];
  for (const c of result.content ?? []) {
    if (c.type === 'text' && typeof c.text === 'string') parts.push(c.text);
    else if (c.type === 'resource_link')
      parts.push(`[link] ${String(c.name ?? '')} ${String(c.uri ?? '')}`.trim());
    else if (c.type === 'resource') {
      const r = c.resource as { uri?: string; text?: string } | undefined;
      parts.push(r?.text ?? `[file] ${r?.uri ?? ''}`);
    } else if (c.type === 'image') {
      const data = typeof c.data === 'string' ? c.data : '';
      const mimeType = typeof c.mimeType === 'string' ? c.mimeType : '';
      if (!data || !PICTURE.test(mimeType)) parts.push('[a picture of a kind that can’t be shown]');
      else if (data.length > MAX_PICTURE_CHARS) parts.push('[a picture, left out: it is too big]');
      else if (images.length >= MAX_PICTURES) parts.push('[one more picture, left out]');
      else {
        images.push({ mimeType, data });
        parts.push(`[picture ${images.length}]`);
      }
    } else if (c.type === 'audio') parts.push('[audio]');
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent, null, 1));
  }
  return {
    text: parts.join('\n\n') || (result.isError ? 'The tool failed without saying why.' : '(empty result)'),
    images,
  };
}

/**
 * One MCP server, remote (Streamable HTTP, or the older SSE transport) or a program on this
 * Mac (stdio). Offivelle Bots is the client; agents never see the server's address or keys.
 */
export class McpDriver implements Driver {
  private client?: Client;
  private transport?: StreamableHTTPClientTransport | SSEClientTransport | StdioClientTransport;
  private signIn?: SignIn;
  /** Calls go one at a time (some servers rotate sign-in tokens on every refresh). */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly id: string) {}

  private get secret(): McpSecret {
    return readSecret<McpSecret>(this.id) ?? {};
  }

  private headers(): Record<string, string> {
    const { token, header } = this.secret;
    if (!token) return {};
    return header && header.toLowerCase() !== 'authorization'
      ? { [header]: token }
      : { authorization: `Bearer ${token}` };
  }

  private async open(kind: 'http' | 'sse' | 'stdio') {
    const s = this.secret;
    const client = new Client(
      { name: 'offivelle', version: VERSION },
      { versionNegotiation: { mode: 'auto' } },
    );
    if (kind === 'stdio') {
      // The owner typed this for this computer: on Windows, with Windows' own backslashes.
      const words = splitCommands(s.command ?? '', process.platform === 'win32' ? 'win32' : 'posix');
      const [command, ...args] = words[0] ?? [];
      if (!command || words.length !== 1)
        throw new Error('give one program to run, e.g. "npx -y some-mcp-server"');
      const cwd = join(paths().home, 'connectors', this.id);
      mkdirSync(join(cwd, '.tmp'), { recursive: true });
      let argv = [command, ...args];
      let env: Record<string, string> = { ...getDefaultEnvironment(), ...(s.env ?? {}) };
      if (!s.fullAccess) {
        // In a box: its own folder is its home (caches, downloads, temp files), logins are hidden,
        // and only the owner's chosen folders can be changed. It may use the internet.
        const boxed = boxArgv(argv, { dir: cwd, internet: true, writable: s.folders ?? [] });
        if (!boxed) {
          throw new Error(
            `${noBoxReason()} Turn on full access for this program only if you trust it completely.`,
          );
        }
        argv = boxed;
        env = {
          ...env,
          HOME: cwd,
          TMPDIR: join(cwd, '.tmp'),
          XDG_CACHE_HOME: join(cwd, '.cache'),
          XDG_CONFIG_HOME: join(cwd, '.config'),
          npm_config_cache: join(cwd, '.npm'),
          PLAYWRIGHT_BROWSERS_PATH: join(cwd, 'browsers'),
        };
      }
      this.transport = new StdioClientTransport({
        command: argv[0] as string,
        args: argv.slice(1),
        env,
        stderr: 'ignore',
        cwd,
      });
    } else {
      const url = new URL(s.url ?? '');
      const useOAuth = !s.token;
      this.signIn = useOAuth ? new SignIn(this.id) : undefined;
      const opts = {
        ...(this.signIn ? { authProvider: this.signIn } : {}),
        requestInit: { headers: this.headers() },
      };
      this.transport =
        kind === 'http' ? new StreamableHTTPClientTransport(url, opts) : new SSEClientTransport(url, opts);
    }
    await client.connect(this.transport);
    this.client = client;
  }

  async start(): Promise<{ tools: DriverTool[]; account?: string }> {
    await this.close();
    const s = this.secret;
    try {
      if (s.command) await this.open('stdio');
      else {
        try {
          await this.open('http');
        } catch (err) {
          if (err instanceof UnauthorizedError) throw err;
          // Older servers only speak the SSE transport (deprecated, still common).
          const status =
            (err as { status?: number; code?: number }).status ?? (err as { code?: number }).code;
          if (status !== 404 && status !== 405) throw err;
          await this.open('sse');
        }
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) throw new NeedsLogin(this.signIn?.authUrl?.toString());
      throw err;
    }
    const tools = await this.listTools();
    const server = this.client?.getServerVersion();
    return { tools, ...(server?.title || server?.name ? { account: server.title ?? server.name } : {}) };
  }

  /** The owner came back from signing in: finish it, then connect for real. */
  async finishSignIn(params: URLSearchParams): Promise<{ tools: DriverTool[]; account?: string }> {
    const expected = this.secret.oauth?.state;
    if (!expected || params.get('state') !== expected)
      throw new Error('This sign-in link is stale — start again');
    const transport = this.transport;
    if (!(transport instanceof StreamableHTTPClientTransport || transport instanceof SSEClientTransport)) {
      throw new Error('no sign-in in progress');
    }
    await transport.finishAuth(params);
    patchSecret<McpSecret>(this.id, {
      oauth: { ...(this.secret.oauth ?? {}), state: undefined, verifier: undefined },
    });
    return this.start();
  }

  private async listTools(): Promise<DriverTool[]> {
    const out: DriverTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await (this.client as Client).listTools(cursor ? { cursor } : undefined);
      for (const t of res.tools) {
        const a = t.annotations ?? {};
        const readOnly = a.readOnlyHint === true;
        out.push({
          name: t.name,
          ...(t.title || a.title ? { title: t.title ?? a.title } : {}),
          description: shortDescription(t.description),
          inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: 'object' },
          readOnly,
          ...(!readOnly && a.destructiveHint !== false ? { destructive: true } : {}),
        });
      }
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return out;
  }

  call(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    const run = async (): Promise<CallResult> => {
      if (!this.client) await this.start();
      const res = await (this.client as Client).callTool(
        { name: tool, arguments: args },
        { timeout: CALL_TIMEOUT_MS },
      );
      const got = readResult(res as Parameters<typeof readResult>[0]);
      return {
        text: got.text,
        ...(res.isError ? { isError: true } : {}),
        ...(got.images.length ? { images: got.images } : {}),
      };
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {
    const c = this.client;
    this.client = undefined;
    await c?.close().catch(() => undefined);
    if (!c) await this.transport?.close().catch(() => undefined);
  }
}
