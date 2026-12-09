import { connect, createServer } from 'node:net';

export interface Ports {
  daemon: number;
  web: number;
  /** An Offivelle Bots daemon is already running on these ports (e.g. `pnpm start`): use it. */
  attach: boolean;
}

/** Whether nothing listens on this port at this address. An address this computer doesn't have counts as free. */
function freeAt(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', (err: NodeJS.ErrnoException) =>
      resolve(err.code !== 'EADDRINUSE' && host !== '127.0.0.1'),
    );
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/**
 * Free on both sides of "localhost". The world's page is opened at localhost, which a browser
 * may reach over IPv6 first: a port another program holds there would show that program's page
 * in our window (and hand it the sign-in link), although the IPv4 side looked free.
 */
/** Whether something answers on this port at this address right now. */
function answersAt(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (answer: boolean) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(400, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export async function portFree(port: number): Promise<boolean> {
  // Being able to listen is not enough: on a Mac a program that listens on every address (a dev
  // server, say) and one that listens on 127.0.0.1 can hold the same port number side by side,
  // and "localhost" may then reach the other one. So nobody may be answering there either.
  for (const host of ['127.0.0.1', '::1']) {
    if (!(await freeAt(port, host)) || (await answersAt(port, host))) return false;
  }
  return true;
}

/**
 * The ports the daemon and the world page use: the usual 7430/7431 (7420 is Offivelle Cluster's);
 * Offivelle Bots itself if it's already there; otherwise the next free pair (7440/7441, 7450/7451, …)
 * instead of failing.
 */
export async function choosePorts(
  isOffivelle: (port: number) => Promise<boolean>,
  free: (port: number) => Promise<boolean> = portFree,
  first = 7430,
): Promise<Ports> {
  if (await isOffivelle(first)) return { daemon: first, web: first + 1, attach: true };
  for (let daemon = first; daemon < first + 200; daemon += 10) {
    if ((await free(daemon)) && (await free(daemon + 1))) return { daemon, web: daemon + 1, attach: false };
  }
  throw new Error('no free ports for Offivelle Bots');
}
