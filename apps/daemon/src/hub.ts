import type { AgentEvent, ServerMessage } from '@offivelle/protocol';
import type { WebSocket } from 'ws';

const FLUSH_MS = 50;

/** Fans new events out to every connected browser, batched at up to 20 Hz. */
export class Hub {
  private readonly clients = new Set<WebSocket>();
  /** In-process listeners (e.g. the vault scribe), called for every event as it's published. */
  private readonly listeners = new Set<(ev: AgentEvent) => void>();
  private pending: AgentEvent[] = [];
  private timer: NodeJS.Timeout | null = null;

  add(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
  }

  get size(): number {
    return this.clients.size;
  }

  subscribe(fn: (ev: AgentEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  publish(ev: AgentEvent): void {
    for (const fn of this.listeners) {
      try {
        fn(ev);
      } catch {
        // a listener's problem never stops the world
      }
    }
    this.pending.push(ev);
    this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  /** Tell every connected browser something that is not an event (it is not kept anywhere). */
  tell(msg: ServerMessage): void {
    const text = JSON.stringify(msg);
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(text);
  }

  send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private flush(): void {
    this.timer = null;
    const items = this.pending;
    this.pending = [];
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) return;
    const msg = JSON.stringify({ t: 'events', from: first.seq, to: last.seq, items } satisfies ServerMessage);
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(msg);
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const ws of this.clients) ws.close(1001, 'daemon shutting down');
  }
}
