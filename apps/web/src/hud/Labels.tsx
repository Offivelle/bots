import type { AgentState, Room } from '@offivelle/protocol';
import { type CSSProperties, useMemo } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { t } from '../i18n/index.ts';
import { reactionsStore } from '../state/reactions.ts';
import { settingsStore } from '../state/settings.ts';
import { selectAgent, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { runtimes } from '../world/director.ts';
import { floorplan } from '../world/floorplan.ts';
import { registerLabel } from '../world/labels.ts';
import { useRooms } from '../world/layout.ts';
import { doingIcon, doingLine, isReady, statusColor } from './format.ts';
import './labels.css';

const AGENT_LABEL_Y = 2.55;

/** Room labels sit just inside each room's corridor side; zone labels at the zone's center. */
function anchorsFor(rooms: readonly Room[]) {
  return {
    rooms: rooms.map((room) => {
      const north = room.rect.z < floorplan.corridor.z0;
      const at = {
        x: room.rect.x + room.rect.w / 2,
        y: 1.4,
        z: north ? room.rect.z + room.rect.d - 0.9 : room.rect.z + 0.9,
      };
      return { room, at };
    }),
    zones: rooms.flatMap((room) =>
      room.zones.map((zone) => ({
        zone,
        at: { x: zone.rect.x + zone.rect.w / 2, y: 1.2, z: zone.rect.z + zone.rect.d / 2 },
      })),
    ),
  };
}

const CONFETTI_COLORS = ['#ffd60a', '#ff375f', '#30d158', '#0a84ff', '#bf5af2', '#ff9f0a'];
/** Pieces fan out upward (−75°…75°), each a little different, then fall and fade. */
const CONFETTI = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  style: {
    '--a': `${-75 + (i / 17) * 150 + (((i * 37) % 13) - 6)}deg`,
    '--d': `${44 + ((i * 53) % 36)}px`,
    '--r': `${((i * 71) % 300) + 120}deg`,
    '--c': CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    '--t': `${((i * 29) % 5) * 40}ms`,
  } as CSSProperties,
}));

function Confetti() {
  return (
    <span className="confetti" aria-hidden="true">
      {CONFETTI.map((p) => (
        <i key={p.id} className="confetti-bit" style={p.style} />
      ))}
    </span>
  );
}

/** From this many people on, idle ones show their name only. */
const CROWD = 12;

function AgentLabel({
  agent,
  selected,
  name,
  doing,
}: {
  agent: AgentState;
  selected: boolean;
  name: boolean;
  doing: boolean;
}) {
  const bubble = useStore(reactionsStore, (s) => s.bubbles[agent.id]);
  const cheer = useStore(reactionsStore, (s) => s.cheers[agent.id]);
  const calm = useStore(settingsStore, (s) => s.reduceMotion);
  const offline = agent.status === 'offline' && !isReady(agent);
  if (!name && !bubble && !cheer) return null;
  return (
    <div
      ref={registerLabel(`agent:${agent.id}`, () => {
        const rt = runtimes.get(agent.id);
        return rt ? { x: rt.pos.x, y: AGENT_LABEL_Y, z: rt.pos.z } : null;
      })}
      className={`label agent-label${selected ? ' selected' : ''}${offline ? ' offline' : ''}`}
    >
      {bubble && (
        <button
          type="button"
          key={bubble.key}
          className={`say${bubble.ask ? ' ask' : ''}${calm ? ' calm' : ''}`}
          onClick={() => selectAgent(agent.id)}
          title={t('Talk to {name}', { name: agent.name })}
        >
          {bubble.to && <span className="say-to">{t('To {name}', { name: bubble.to })}</span>}
          {bubble.text}
        </button>
      )}
      {cheer?.confetti && !calm && <Confetti key={cheer.key} />}
      {name && (
        <button type="button" className="name" onClick={() => selectAgent(agent.id)}>
          <span className="dot" style={{ background: statusColor(agent) }} />
          {agent.positionId === 'ceo' && (
            <span className="crown" title={t('CEO')}>
              <Icon name="crown" size={10} fill="currentColor" strokeWidth={0} />
            </span>
          )}
          {agent.name}
          {agent.subagents > 0 && <span className="interns">+{agent.subagents}</span>}
        </button>
      )}
      {name && !offline && doing && (
        <div className="doing">
          <Icon name={doingIcon(agent)} size={11} /> {doingLine(agent)}
        </div>
      )}
    </div>
  );
}

export function Labels() {
  const rooms = useRooms();
  const anchors = useMemo(() => anchorsFor(rooms), [rooms]);
  const agents = useStore(
    worldStore,
    useShallow((s) => Object.values(s.world.agents)),
  );
  const selected = useStore(worldStore, (s) => s.selectedAgentId);
  const show = useStore(
    settingsStore,
    useShallow((s) => ({
      rooms: s.roomLabels,
      zones: s.zoneLabels,
      agents: s.agentLabels,
      doing: s.doingLabels,
    })),
  );
  return (
    <div className="labels">
      {show.rooms &&
        anchors.rooms.map(({ room, at }) => (
          <div key={room.id} ref={registerLabel(`room:${room.id}`, () => at)} className="label room-label">
            <span className="dot" style={{ background: room.accent, color: room.accent }} />
            {room.name}
          </div>
        ))}
      {show.zones &&
        anchors.zones.map(({ zone, at }) => (
          <div key={zone.id} ref={registerLabel(`zone:${zone.id}`, () => at)} className="label zone-label">
            {zone.name}
          </div>
        ))}
      {agents.map((a) => (
        <AgentLabel
          key={a.id}
          agent={a}
          selected={a.id === selected}
          name={show.agents}
          // In a big team, "Ready — waiting for work" under every name hides the ones who are
          // doing something: there the line is kept for those at work and the one you picked.
          doing={show.doing && (agents.length <= CROWD || a.id === selected || !isReady(a))}
        />
      ))}
    </div>
  );
}
