import { timingSafeEqual } from 'node:crypto';
import { cookieName, DAEMON_PORT, lanEnabled, lanHosts, type Tokens, WEB_PORT } from '@offivelle/runtime';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** (Per world: two worlds on one computer share the browser's cookies for localhost.) */
export const ADMIN_COOKIE = cookieName('mw_admin');

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const ALLOWED_HOSTS = new Set(LOCAL_HOSTS.flatMap((h) => [`${h}:${DAEMON_PORT}`, `${h}:${WEB_PORT}`]));
// Phone mode: the web page (port 7431) is also reachable from the home network; the daemon
// itself still listens on 127.0.0.1 only and is reached through the web server's proxy.
if (lanEnabled()) for (const h of lanHosts()) ALLOWED_HOSTS.add(`${h}:${WEB_PORT}`);
const ALLOWED_ORIGINS = new Set([...ALLOWED_HOSTS].map((h) => `http://${h}`));
// On your own server: the names it is reached by through a private network you control (e.g.
// "offivelle.tail1234.ts.net" from `tailscale serve`). Tokens are still required; this only
// widens the DNS-rebinding guard to those exact names.
for (const name of (process.env.OFFIVELLE_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter((h) => /^[a-z0-9.-]+(:\d+)?$/.test(h))) {
  ALLOWED_HOSTS.add(name);
  ALLOWED_ORIGINS.add(`https://${name}`);
  ALLOWED_ORIGINS.add(`http://${name}`);
}

/** Names added while running (Settings → Phone), so turning phone access off removes exactly them. */
const added = new Set<string>();

/** Phone access: the daemon also answers to this name (a home-network address, or a ts.net name). */
export function allowHost(host: string, https = false): void {
  if (ALLOWED_HOSTS.has(host) && !added.has(host)) return;
  added.add(host);
  ALLOWED_HOSTS.add(host);
  ALLOWED_ORIGINS.add(`http://${host}`);
  if (https) ALLOWED_ORIGINS.add(`https://${host}`);
}

export function forgetHost(host: string): void {
  if (!added.delete(host)) return;
  ALLOWED_HOSTS.delete(host);
  ALLOWED_ORIGINS.delete(`http://${host}`);
  ALLOWED_ORIGINS.delete(`https://${host}`);
}

export function safeEqual(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function cookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
}

/**
 * DNS-rebinding guard: only answer requests addressed to our own loopback host:port,
 * and only from our own pages when the browser sends an Origin.
 */
/** A loopback name on the port this request actually arrived on (a world started on another port). */
function ownLoopback(host: string, req: FastifyRequest): boolean {
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(host);
  return !!m && Number(m[2]) === req.socket?.localPort;
}

export function checkHostAndOrigin(req: FastifyRequest, reply: FastifyReply): boolean {
  const host = req.headers.host;
  if (!host || !(ALLOWED_HOSTS.has(host) || ownLoopback(host, req))) {
    reply.code(403).send({ error: 'forbidden host' });
    return false;
  }
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    // The preview frame has no origin on purpose (it is cut off from the app): the pages in it
    // may fetch their own files, and only those — the route checks the pass in the address.
    const preview = origin === 'null' && req.method === 'GET' && (req.url ?? '').startsWith('/v1/preview/');
    if (!preview) {
      reply.code(403).send({ error: 'forbidden origin' });
      return false;
    }
  }
  return true;
}

export function isAdmin(req: FastifyRequest, tokens: Tokens): boolean {
  // The daemon's access table (access.ts) already let this person through for this route.
  if ((req as FastifyRequest & { actor?: unknown }).actor) return true;
  const query = (req.query as Record<string, string | undefined> | undefined)?.token;
  return (
    safeEqual(cookie(req, ADMIN_COOKIE), tokens.admin) ||
    safeEqual(bearer(req), tokens.admin) ||
    safeEqual(query, tokens.admin)
  );
}

export function isIngest(req: FastifyRequest, tokens: Tokens): boolean {
  const b = bearer(req);
  return safeEqual(b, tokens.ingest) || safeEqual(b, tokens.admin);
}

export function adminCookieHeader(token: string): string {
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
}
