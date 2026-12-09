import { type Connection, SYSTEM_AGENT_ID } from '@offivelle/protocol';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';

/** Put a connection (never its secrets) into the world, so the owner sees it live. */
export function publishConnection(log: EventLog, hub: Hub, connection: Connection, text?: string): void {
  hub.publish(
    log.append({
      source: 'daemon',
      kind: 'world.changed',
      agentId: SYSTEM_AGENT_ID,
      ...(text ? { text } : {}),
      data: { change: { op: 'connection.upsert', connection } },
    }),
  );
}

export function unpublishConnection(log: EventLog, hub: Hub, id: string, text?: string): void {
  hub.publish(
    log.append({
      source: 'daemon',
      kind: 'world.changed',
      agentId: SYSTEM_AGENT_ID,
      ...(text ? { text } : {}),
      data: { change: { op: 'connection.remove', connectionId: id } },
    }),
  );
}
