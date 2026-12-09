import type { Safe } from './store.ts';

/**
 * Where the safe's key comes from. Inside the desktop app the daemon runs as Electron's utility
 * process: it asks the app, which keeps the key in the operating system's own safe and answers
 * with a message (never an environment variable or a file a bot could read). Anywhere else (from
 * source, on a server) a key file next to the data is used, and the safe says it is weaker.
 */

interface ParentPort {
  on(event: 'message', listener: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

export function unlockSafe(safe: Safe): void {
  const port = (process as unknown as { parentPort?: ParentPort }).parentPort;
  if (!port) {
    try {
      safe.unlockWithFile();
    } catch {
      /* stays locked: the screen says so */
    }
    return;
  }
  port.on('message', (e) => {
    const m = e.data as { t?: string; key?: string; weak?: boolean } | null;
    if (m?.t !== 'safe-key' || typeof m.key !== 'string') return;
    try {
      safe.unlock(Buffer.from(m.key, 'base64'), m.weak === true);
    } catch {
      /* a wrong key: stays locked */
    }
  });
  port.postMessage({ t: 'safe-key?' });
}
