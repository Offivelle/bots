import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appVersion } from '@offivelle/runtime';
import { HttpError } from './company.ts';
import type { ToolImage } from './connectors/driver.ts';
import { callExtras, type Office } from './office.ts';
import type { RunIdentity } from './runner.ts';

/** Bearer tokens that exist only while one agent run is going — the run's identity on /mcp. */
export class RunTokens {
  private readonly byToken = new Map<string, RunIdentity>();

  issue(who: RunIdentity): string {
    const token = randomBytes(24).toString('base64url');
    this.byToken.set(token, who);
    return token;
  }

  revoke(token: string): void {
    this.byToken.delete(token);
  }

  lookup(header: string | undefined): RunIdentity | undefined {
    const token = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1];
    if (!token) return undefined;
    for (const [known, who] of this.byToken) {
      const a = Buffer.from(known);
      const b = Buffer.from(token);
      if (a.length === b.length && timingSafeEqual(a, b)) return who;
    }
    return undefined;
  }
}

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type RpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } };

async function handleOne(msg: RpcRequest, who: RunIdentity, office: Office): Promise<RpcResponse | null> {
  const id = msg.id ?? null;
  const isNotification = msg.id === undefined;
  const ok = (result: unknown): RpcResponse => ({ jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string): RpcResponse => ({
    jsonrpc: '2.0',
    id,
    error: { code, message },
  });

  switch (msg.method) {
    case 'initialize': {
      const asked = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '';
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'offivelle', title: 'Offivelle Bots company tools', version: appVersion() },
        instructions:
          'Company tools for your job at Offivelle Bots: see the team, hand out and finish tasks, ask the owner, and (for the CEO) request hires.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: office.toolsFor(who.agentId, who.brain) });
    case 'tools/call': {
      const name = typeof msg.params?.name === 'string' ? msg.params.name : '';
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const extras: { images: ToolImage[] } = { images: [] };
        const text = await callExtras.run(extras, () => office.callTool(who, name, args));
        return ok({
          content: [
            { type: 'text', text },
            // Pictures the tool gave back, for the brain to look at (the text says which is which).
            ...extras.images.map((i) => ({ type: 'image', data: i.data, mimeType: i.mimeType })),
          ],
        });
      } catch (err) {
        // Tool errors go back to the agent as a result it can read and fix, not as a protocol error.
        const message = err instanceof HttpError ? err.message : 'something went wrong';
        return ok({ content: [{ type: 'text', text: `Error: ${message}` }], isError: true });
      }
    }
    default:
      if (isNotification) return null;
      if (msg.method?.startsWith('notifications/')) return null;
      return fail(-32601, `method not found: ${msg.method}`);
  }
}

/**
 * MCP over Streamable HTTP, the simple way: every POST gets a plain JSON reply (no SSE
 * stream, no server-initiated messages). Notifications get 202 with no body.
 */
export async function handleMcp(
  body: unknown,
  who: RunIdentity,
  office: Office,
): Promise<{ status: number; body?: unknown }> {
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as RpcRequest[];
  if (messages.length === 0 || messages.some((m) => !m || typeof m !== 'object')) {
    return {
      status: 400,
      body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request' } },
    };
  }
  const replies = (await Promise.all(messages.map((m) => handleOne(m, who, office)))).filter(
    (r): r is RpcResponse => r !== null,
  );
  if (replies.length === 0) return { status: 202 };
  return { status: 200, body: batch ? replies : replies[0] };
}
