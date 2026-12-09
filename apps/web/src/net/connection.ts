import type { ClientMessage, ServerMessage } from '@offivelle/protocol';
import { applyEvents, applySnapshot, applyWriting, worldStore } from '../state/worldStore.ts';

const MAX_BACKOFF_MS = 5000;

/**
 * Swap a sign-in link for the HttpOnly cookie, then drop it from the URL: `?token=` (the Mac's own
 * link) or `?pair=` (a one-time code from the QR code in Settings → Phone: this phone's own key).
 */
async function exchangeTokenFromUrl(): Promise<void> {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('token');
  const pair = url.searchParams.get('pair');
  if (!token && !pair) return;
  await fetch(
    pair
      ? `/v1/auth/pair?code=${encodeURIComponent(pair)}`
      : `/v1/auth/exchange?token=${encodeURIComponent(token ?? '')}`,
    { credentials: 'same-origin' },
  );
  url.searchParams.delete('token');
  url.searchParams.delete('pair');
  window.history.replaceState(null, '', url.toString());
}

/** true = signed in · false = daemon says 401 · null = daemon unreachable (the dev proxy answers 5xx). */
async function authorized(): Promise<boolean | null> {
  try {
    const res = await fetch('/v1/state', { credentials: 'same-origin' });
    if (res.status === 401) return false;
    return res.ok ? true : null;
  } catch {
    return null;
  }
}

/** Keeps one live WebSocket to the daemon, reconnecting and resyncing by `seq`. */
export function startConnection(): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let timer: number | undefined;

  const send = (msg: ClientMessage) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const schedule = () => {
    if (stopped) return;
    const delay = Math.min(MAX_BACKOFF_MS, 400 * 2 ** attempt);
    attempt += 1;
    timer = window.setTimeout(open, delay);
  };

  async function open() {
    if (stopped) return;
    worldStore.setState({
      connection: worldStore.getState().connection === 'live' ? 'offline' : 'connecting',
    });
    const ok = await authorized();
    if (ok === false) {
      // Keep checking: signing in from another tab (pnpm offivelle open) sets the cookie for this one too.
      worldStore.setState({ connection: 'unauthorized' });
      schedule();
      return;
    }
    if (ok === null) {
      worldStore.setState({ connection: 'offline' });
      schedule();
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${window.location.host}/v1/ws`);
    ws.onopen = () => {
      attempt = 0;
      worldStore.setState({ connection: 'live' });
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as ServerMessage;
      if (msg.t === 'snapshot') applySnapshot(msg.state, msg.recent);
      else if (msg.t === 'events') {
        const gapFrom = applyEvents(msg.items);
        if (gapFrom !== null) send({ t: 'subscribe', sinceSeq: gapFrom });
      } else if (msg.t === 'writing') applyWriting(msg.agentId, msg.text);
    };
    ws.onclose = () => {
      ws = null;
      if (stopped) return;
      worldStore.setState({ connection: 'offline' });
      schedule();
    };
  }

  void exchangeTokenFromUrl().then(open);

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    ws?.close();
  };
}
