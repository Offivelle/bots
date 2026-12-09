import {
  type AppearanceCommand,
  type AppearanceState,
  appearanceItem,
  isThreadSkin,
  ownsItem,
  roomTheme,
  rosterSkin,
  SYSTEM_AGENT_ID,
  THREAD_COLLECTION,
} from '@offivelle/protocol';
import { characterExists } from './characters.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';

export class AppearanceError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
/** Used by the legacy hire/edit routes too; they cannot bypass a skin entitlement. */
export function checkSkin(state: AppearanceState, skin: string | undefined) {
  if (!skin) return;
  const item = appearanceItem(skin);
  if (item && item.kind !== 'skin') throw new AppearanceError(400, 'Choose a character skin.');
  if (item && !ownsItem(state, item.id))
    throw new AppearanceError(403, `Add ${item.name} to your collection before equipping it.`);
  if (skin.startsWith('CommonThread_') && !item)
    throw new AppearanceError(400, 'Unknown Common Thread skin.');
  if (skin.startsWith('char:') && !characterExists(skin.slice(5)))
    throw new AppearanceError(400, 'That character is no longer here — add it again.');
}

export function changeAppearance(log: EventLog, hub: Hub, command: AppearanceCommand) {
  const state: AppearanceState = structuredClone(log.state.appearance);
  state.previous ??= {};
  const dressed: Array<{ id: string; skin: string }> = [];
  const owned = (id: string, kinds: string[]) => {
    if (id === 'realistic') return;
    const item = appearanceItem(id);
    if (!item || !kinds.includes(item.kind))
      throw new AppearanceError(400, 'This item does not fit that appearance slot.');
    if (!ownsItem(state, id)) throw new AppearanceError(403, 'You do not own this item.');
  };
  /** Collection skins remember the realistic person underneath; "realistic" brings them back. */
  const skin = (id: string, agentId: string) => {
    owned(id, ['skin']);
    const agent = log.state.agents[agentId];
    if (!agent) throw new AppearanceError(404, 'Unknown character.');
    const current = agent.appearance;
    if (id === 'realistic') {
      const before = state.previous[agentId];
      delete state.previous[agentId];
      if (isThreadSkin(current) || current === undefined) dressed.push({ id: agentId, skin: before ?? id });
      return;
    }
    if (current && !isThreadSkin(current) && current !== 'realistic') state.previous[agentId] = current;
    dressed.push({ id: agentId, skin: id });
  };
  const room = (id: string, roomId: string) => {
    owned(id, ['walls', 'environment']);
    const item = appearanceItem(id);
    if (item && !item.roomIds?.includes(roomId))
      throw new AppearanceError(400, `${item.name} is made for another room.`);
    state.rooms[roomId] = id;
  };
  switch (command.action) {
    case 'acquire': {
      const item = appearanceItem(command.itemId);
      if (!item) throw new AppearanceError(404, 'Unknown appearance item.');
      // Never accept prices, payment status, or ownership from the browser.
      if (item.priceCents !== 0) throw new AppearanceError(503, 'Verified checkout is not connected.');
      if (ownsItem(state, item.id) && (item.includes ?? []).every((id) => ownsItem(state, id))) return state;
      state.owned = [...new Set([...state.owned, item.id])];
      break;
    }
    case 'skin':
      skin(command.itemId, command.agentId);
      break;
    case 'room':
      room(command.itemId, command.roomId);
      break;
    case 'collection': {
      owned(THREAD_COLLECTION, ['collection']);
      const agent = log.state.agents[command.agentId];
      skin(rosterSkin(agent?.departmentId), command.agentId);
      const theme = roomTheme(command.roomId);
      if (!theme) throw new AppearanceError(400, 'This room keeps its original look for now.');
      room(theme, command.roomId);
      break;
    }
    case 'company': {
      owned(THREAD_COLLECTION, ['collection']);
      for (const agent of Object.values(log.state.agents))
        skin(command.look === 'collection' ? rosterSkin(agent.departmentId) : 'realistic', agent.id);
      for (const item of appearanceItem(THREAD_COLLECTION)?.includes ?? []) {
        for (const roomId of appearanceItem(item)?.roomIds ?? []) {
          if (command.look === 'realistic') state.rooms[roomId] = 'realistic';
          else if (roomTheme(roomId) === item) state.rooms[roomId] = item;
        }
      }
      break;
    }
    case 'defaults': {
      // A collection as the default: each agent or room gets that collection's own pick.
      owned(command.character, command.character === THREAD_COLLECTION ? ['collection'] : ['skin']);
      owned(command.office, command.office === THREAD_COLLECTION ? ['collection'] : ['walls', 'environment']);
      state.defaults = { character: command.character, office: command.office };
      break;
    }
  }
  hub.publish(
    log.append({
      source: 'user',
      kind: 'world.changed',
      agentId: SYSTEM_AGENT_ID,
      data: {
        change: {
          op: 'appearance.update',
          appearance: state,
          ...(dressed.length === 1 ? { agent: dressed[0] } : dressed.length ? { agents: dressed } : {}),
        },
      },
    }),
  );
  return state;
}
