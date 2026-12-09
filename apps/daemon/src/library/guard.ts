import { createServer, type IncomingMessage, request } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

/**
 * The door to an installed app's page. The app listens on 127.0.0.1 inside its box (or its
 * container); the owner's app window or browser tab reaches it only through this small proxy,
 * which:
 * - answers only to its own address (127.0.0.1:<port> or localhost:<port>), so a website that
 *   points one of its names at this computer (DNS rebinding) gets nothing;
 * - refuses what other websites ask in the background (another Origin, a cross-site fetch, a
 *   form posted from elsewhere): from outside, only opening the app itself works;
 * - never passes on Offivelle Bots' own sign-in cookies (browsers send a host's cookies to all of
 *   its ports, so an app on localhost would otherwise see them);
 * - notes every use, so an app nobody uses stops on its own.
 */

/**
 * Cookies that sign people in to Offivelle Bots itself — this world's and every other world's on
 * this computer (they all live on localhost): never for an app.
 */
const OWN_COOKIE = /^mw_(admin|member|device)(_[a-z0-9]{6})?$/;

export interface Guard {
  port: number;
  /** Open live connections and requests in progress (an open window counts as use). */
  active(): number;
  close(): Promise<void>;
}

/** Why a request is refused, or null when it may pass. */
export function refuse(
  port: number,
  req: Pick<IncomingMessage, 'headers' | 'method'>,
): 'wrong address' | 'another website' | null {
  const own = [`127.0.0.1:${port}`, `localhost:${port}`];
  const host = String(req.headers.host ?? '').toLowerCase();
  if (!own.includes(host)) return 'wrong address';
  const origin = req.headers.origin;
  if (origin !== undefined && !own.some((o) => origin.toLowerCase() === `http://${o}`))
    return 'another website';
  const site = req.headers['sec-fetch-site'];
  const mode = req.headers['sec-fetch-mode'];
  if (site && site !== 'same-origin' && site !== 'none') {
    // Coming from another page: only plain opening (a link, a bookmark), never a background request.
    const opening = mode === 'navigate' && (req.method === 'GET' || req.method === 'HEAD');
    if (!opening) return 'another website';
  }
  return null;
}

/** The Cookie header without Offivelle Bots' own sign-in cookies (undefined when nothing is left). */
export function withoutOwnCookies(cookie: string | undefined): string | undefined {
  if (!cookie) return undefined;
  const kept = cookie
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c && !OWN_COOKIE.test(c.slice(0, c.indexOf('=') < 0 ? c.length : c.indexOf('=')).trim()));
  return kept.length ? kept.join('; ') : undefined;
}

const NO = (why: string) =>
  why === 'wrong address'
    ? 'This app only answers at its own address.'
    : 'Another website tried to use this app. Offivelle Bots blocked it.';

/** Start the door on 127.0.0.1:`port`, passing what it lets through to 127.0.0.1:`target`. */
export function startGuard(opts: {
  port: number;
  target: number;
  used: () => void;
  /**
   * Headers only this door adds on the way in (a key that what is behind it asks for). Whatever a
   * visitor sent under the same names is dropped first.
   */
  add?: Record<string, string>;
}): Promise<Guard> {
  const { port, target, used } = opts;
  const add = Object.fromEntries(Object.entries(opts.add ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const upgraded = new Set<Duplex>();
  let inFlight = 0;
  const server = createServer((req, res) => {
    const why = refuse(port, req);
    if (why) {
      res.writeHead(why === 'wrong address' ? 421 : 403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(NO(why));
      return;
    }
    used();
    inFlight++;
    res.once('close', () => {
      inFlight--;
    });
    const headers = { ...req.headers, ...add };
    const cookie = withoutOwnCookies(req.headers.cookie);
    if (cookie) headers.cookie = cookie;
    else delete headers.cookie;
    const up = request(
      { host: '127.0.0.1', port: target, method: req.method, path: req.url, headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.rawHeaders);
        answer.pipe(res);
      },
    );
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The app is not answering right now.');
    });
    req.pipe(up);
  });

  // Live updates (WebSockets): the same checks, then the two sides are joined.
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const why = refuse(port, req);
    if (why) {
      socket.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\n${NO(why)}`);
      return;
    }
    used();
    const up: Socket = connect(target, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i] as string;
        let value = req.rawHeaders[i + 1] as string;
        if (name.toLowerCase() in add) continue; // only the door's own value goes in
        if (name.toLowerCase() === 'cookie') {
          const kept = withoutOwnCookies(value);
          if (!kept) continue;
          value = kept;
        }
        lines.push(`${name}: ${value}`);
      }
      for (const [name, value] of Object.entries(add)) lines.push(`${name}: ${value}`);
      up.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      socket.pipe(up).pipe(socket);
      // (Only once joined: reading earlier would lose what arrives before the app answers.)
      socket.on('data', used);
    });
    upgraded.add(socket);
    const end = () => {
      upgraded.delete(socket);
      socket.destroy();
      up.destroy();
    };
    // Either side leaving ends it (a live connection isn't left half open).
    for (const side of [socket, up]) for (const e of ['end', 'close', 'error']) side.on(e, end);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve({
        port,
        active: () => inFlight + upgraded.size,
        close: () =>
          new Promise<void>((done) => {
            for (const s of upgraded) s.destroy();
            upgraded.clear();
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
