import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import { focusRoom, selectAgent, worldStore } from '../state/worldStore.ts';
import { runtimes } from '../world/director.ts';
import { floorplan } from '../world/floorplan.ts';
import { useRooms } from '../world/layout.ts';
import { statusColor } from './format.ts';

/** Floor plan at a glance: click a room to fly there, click a dot to select its agent. */
export function Minimap() {
  const rooms = useRooms();
  const focus = useStore(worldStore, (s) => s.focusRoomId);
  const agents = useStore(worldStore, (s) => s.world.agents);
  const selected = useStore(worldStore, (s) => s.selectedAgentId);
  const [, setTick] = useState(0);

  // Agents move every frame; the map only needs a few updates a second.
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 300);
    return () => window.clearInterval(t);
  }, []);

  const minX = Math.min(0, ...rooms.map((r) => r.rect.x));
  const maxX = floorplan.size.w;
  const d = floorplan.size.d;
  const { z0, z1 } = floorplan.corridor;

  return (
    <svg
      className="minimap glass"
      viewBox={`${minX - 1} -1 ${maxX - minX + 2} ${d + 2}`}
      role="img"
      aria-label={t('Floor plan')}
    >
      <rect x={minX} y={z0} width={maxX - minX} height={z1 - z0} className="corridor" />
      {rooms.map((room) => (
        // biome-ignore lint/a11y/useSemanticElements: an SVG shape is the natural hit target on a map
        <rect
          key={room.id}
          role="button"
          tabIndex={0}
          aria-label={room.name}
          x={room.rect.x + 0.15}
          y={room.rect.z + 0.15}
          width={room.rect.w - 0.3}
          height={room.rect.d - 0.3}
          rx={0.6}
          className={`mm-room${focus === room.id ? ' active' : ''}`}
          style={{ fill: room.accent }}
          onClick={() => focusRoom(room.id)}
          onKeyDown={(e) => e.key === 'Enter' && focusRoom(room.id)}
        />
      ))}
      {Object.values(agents).map((a) => {
        const rt = runtimes.get(a.id);
        if (!rt) return null;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: decorative dot; agents are also selectable from labels and the feed
          <circle
            key={a.id}
            cx={rt.pos.x}
            cy={rt.pos.z}
            r={a.id === selected ? 1.05 : 0.8}
            className="mm-agent"
            style={{ fill: statusColor(a) }}
            onClick={() => selectAgent(a.id)}
          />
        );
      })}
    </svg>
  );
}
