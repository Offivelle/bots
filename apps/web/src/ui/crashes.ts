import { createStore } from 'zustand/vanilla';
import { DEMO } from '../demo/mode.ts';
import { api } from '../net/api.ts';
import { SITE } from '../site/mode.ts';

/**
 * A screen failed to draw. The daemon keeps what happened; whether it is ever sent is the
 * owner's answer to one question (hud/CrashAsk.tsx), and until then nothing leaves the computer.
 */

/** Goes up each time a crash was handed over, so the question can look again. */
export const crashStore = createStore<{ seen: number }>(() => ({ seen: 0 }));

export function reportCrash(where: string, error: Error, componentStack?: string): void {
  // The demo and the website have no daemon and nothing to report to.
  if (DEMO || SITE) return;
  const what = [
    error.stack ?? `${error.name}: ${error.message}`,
    componentStack?.trim().split('\n').slice(0, 8).join('\n'),
  ]
    .filter(Boolean)
    .join('\n');
  void api
    .recordCrash(where, what)
    .then(() => crashStore.setState((s) => ({ seen: s.seen + 1 })))
    .catch(() => {
      // the daemon itself is unreachable: there is nobody to tell
    });
}
