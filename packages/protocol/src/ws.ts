import { z } from 'zod';
import type { AgentEvent } from './agent-event.ts';
import type { WorldState } from './world-state.ts';

/** Daemon → browser messages. */
export type ServerMessage =
  | { t: 'hello'; v: 1; serverTime: number; seq: number }
  | { t: 'snapshot'; seq: number; state: WorldState; recent: AgentEvent[] }
  | { t: 'events'; from: number; to: number; items: AgentEvent[] }
  /**
   * An agent's reply as far as it has been written (the whole text so far, a few times a second).
   * Never logged: the finished reply arrives as a `message` event, which replaces it.
   */
  | { t: 'writing'; agentId: string; text: string }
  | { t: 'error'; message: string };

/** Browser → daemon messages. */
export const ClientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('subscribe'), sinceSeq: z.number().int().nonnegative() }),
  z.object({ t: z.literal('ping') }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;
