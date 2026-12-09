import { OWNER, type Role, roleLevel } from '@offivelle/protocol';
import type { Tokens } from '@offivelle/runtime';
import type { FastifyRequest } from 'fastify';
import { DEVICE_COOKIE, type Devices } from './devices.ts';
import { type Actor, MEMBER_COOKIE, type Members } from './members.ts';
import { ADMIN_COOKIE, safeEqual } from './security.ts';

/**
 * Who may call what — one table for the whole daemon. Reading is for everyone in the company;
 * changing things is for admins unless listed below; people, keys, billing, backups, terminals
 * and setup stay the owner's. Routes that prove themselves another way (run tokens, the Builder
 * hook, webhook secrets, sign-in callbacks) are "self".
 */
export type Need = Role | 'self';

const SELF = new Set([
  'POST /mcp',
  'GET /mcp',
  'DELETE /mcp',
  'POST /v1/runs/hook',
  'POST /v1/ingest/claude-hook',
  'POST /v1/hooks/:id/:secret',
  'GET /v1/connectors/oauth/callback',
  'GET /v1/auth/exchange',
  'GET /v1/health',
  'GET /v1/members/join',
  'GET /v1/auth/pair',
  // An agent's own files in the preview frame: the long random pass in the address is the proof.
  'GET /v1/preview/:pass/*',
  'GET /*',
]);

const OWNER_ONLY = [
  /^(GET|POST|PATCH|DELETE) \/v1\/members(\/|$)/,
  /^(GET|POST|DELETE) \/v1\/brains\/keys/,
  /^(GET|PUT) \/v1\/phone$/,
  // Signed-in phones and browsers, and the Telegram chat: seeing and signing them out.
  /^(GET|POST) \/v1\/devices/,
  /^POST \/v1\/connectors\/telegram\/unlink$/,
  /^POST \/v1\/phone\/test-approval$/,
  /^(POST|DELETE) \/v1\/push\/subscribe$/,
  /^POST \/v1\/push\/test$/,
  /^POST \/v1\/backup$/,
  /^GET \/v1\/backups$/,
  /^(GET|POST|DELETE) \/v1\/terminals/,
  /^POST \/v1\/system\/:cli\/update$/,
  /^(POST|DELETE) \/v1\/integrations\/huggingface$/,
  /^(GET|POST) \/v1\/setup/,
  /^(GET|POST) \/v1\/device/,
  /^(GET|POST) \/v1\/usage$/,
  /^POST \/v1\/agents\/:id\/remote/,
  // Billing and budgets are part of company settings.
  /^PATCH \/v1\/company$/,
  // Installed apps: opening one (it starts, with the owner's data), their keys, Apple's container tool.
  /^POST \/v1\/library\/:id\/open$/,
  /^POST \/v1\/library\/:id\/keys$/,
  /^POST \/v1\/library\/container-tool\/install$/,
  // Bringing another assistant's memory over: it reads files on this Mac and changes the brief.
  /^(GET|POST) \/v1\/import\//,
];

/**
 * What a phone may not do, even though it signs in as the owner. A lost or stolen phone can stop
 * work, answer requests (risky ones still wait for the Mac), chat and give tasks. It can't open
 * the Mac up (a terminal, AI keys, people, backups, setup) or change how the company works
 * (budgets, the team, an agent's abilities, installs, apps and their keys). That happens on the Mac.
 */
const MAC_ONLY = [
  /^[A-Z]+ \/v1\/terminals/,
  /^[A-Z]+ \/v1\/brains\/keys/,
  /^(POST|PATCH|DELETE) \/v1\/members/,
  /^[A-Z]+ \/v1\/backups?$/,
  /^POST \/v1\/setup\//,
  /^POST \/v1\/system\/:cli\/update$/,
  /^[A-Z]+ \/v1\/integrations\//,
  /^POST \/v1\/agents\/:id\/remote/,
  /^[A-Z]+ \/v1\/import\//,
  /^PATCH \/v1\/company$/,
  /^PUT \/v1\/phone$/,
  /^POST \/v1\/usage$/,
  /^POST \/v1\/departments$/,
  /^POST \/v1\/agents$/,
  /^(PATCH|DELETE) \/v1\/agents\/:id$/,
  /^(PATCH|DELETE) \/v1\/automations\/:id$/,
  // Installing and changing tools, apps and connections (stopping an app or unlinking Telegram is fine).
  /^(POST|PATCH|DELETE) \/v1\/library(?!\/:id\/stop$)/,
  /^(POST|PATCH|DELETE) \/v1\/connectors(?!\/telegram\/unlink$)/,
];

/** Something only the Mac may do (see MAC_ONLY), by its route pattern. */
export const macOnly = (method: string, route: string | undefined): boolean =>
  !!route && MAC_ONLY.some((re) => re.test(`${method} ${route}`));

const MEMBER = new Set(['POST /v1/agents/:id/chat', 'POST /v1/tasks']);

const MANAGER = new Set([
  'POST /v1/approvals/:id',
  'POST /v1/killswitch',
  'POST /v1/pause',
  'POST /v1/agents/:id/stop',
  'POST /v1/tasks/:id/cancel',
  'POST /v1/decisions/:id/feedback',
]);

/** What a route needs, by its pattern (e.g. "POST /v1/agents/:id/chat"). */
export function accessFor(method: string, route: string | undefined): Need {
  if (!route) return 'self'; // no such route: the 404 says nothing
  const key = `${method} ${route}`;
  if (SELF.has(key)) return 'self';
  if (OWNER_ONLY.some((re) => re.test(key))) return 'owner';
  if (MEMBER.has(key)) return 'member';
  if (MANAGER.has(key)) return 'manager';
  return method === 'GET' || method === 'HEAD' ? 'viewer' : 'admin';
}

function cookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/** The owner (admin token, or a phone's own key) or a member (their own key), if any. */
export function resolveActor(
  req: FastifyRequest,
  tokens: Tokens,
  members: Members,
  devices?: Devices,
): Actor | undefined {
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : undefined;
  const query = (req.query as Record<string, string | undefined> | undefined)?.token;
  if (
    safeEqual(cookie(req, ADMIN_COOKIE), tokens.admin) ||
    safeEqual(bearer, tokens.admin) ||
    safeEqual(query, tokens.admin)
  ) {
    return { id: OWNER, name: 'the owner', role: 'owner' };
  }
  const device = devices?.byToken(cookie(req, DEVICE_COOKIE));
  if (device) {
    return {
      id: OWNER,
      name: 'the owner',
      role: 'owner',
      device: { id: device.id, name: device.name, via: device.via },
    };
  }
  return members.byToken(cookie(req, MEMBER_COOKIE) ?? bearer);
}

/** The Mac's main key came as a cookie (not as a bearer token or in the link). */
export function mainKeyCookie(req: FastifyRequest, tokens: Tokens): boolean {
  return safeEqual(cookie(req, ADMIN_COOKIE), tokens.admin);
}

export const allowed = (actor: Actor | undefined, need: Need) =>
  need === 'self' || (!!actor && roleLevel(actor.role) >= roleLevel(need));

/** The person behind a request (set by the access check). */
export function actorOf(req: FastifyRequest): Actor | undefined {
  return (req as FastifyRequest & { actor?: Actor }).actor;
}

export function memberCookieHeader(token: string): string {
  return `${MEMBER_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`;
}
