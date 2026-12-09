import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { DEMO } from '../demo/mode.ts';
import { t } from '../i18n/index.ts';
import { settingsStore } from '../state/settings.ts';
import { focusRoom, openDialog, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { useRooms } from '../world/layout.ts';
import { GettingStarted } from './GettingStarted.tsx';
import { openLibrary } from './library/store.ts';
import { Minimap } from './Minimap.tsx';

export function RoomRail() {
  const rooms = useRooms();
  const focus = useStore(worldStore, (s) => s.focusRoomId);
  const minimap = useStore(settingsStore, (s) => s.showMinimap);
  const counts = useStore(
    worldStore,
    useShallow((s) => {
      const out: Record<string, number> = {};
      for (const a of Object.values(s.world.agents)) out[a.homeRoomId] = (out[a.homeRoomId] ?? 0) + 1;
      return out;
    }),
  );

  return (
    // On phones the rail is a menu (the top bar's menu button); picking a room closes it.
    <div className="left" onClickCapture={() => document.body.classList.remove('rooms-open')}>
      <nav className="rail glass" aria-label={t('Rooms')}>
        <button
          type="button"
          className={`room${focus === null ? ' active' : ''}`}
          onClick={() => focusRoom(null)}
        >
          <span className="dot overview" />
          <span className="name">{t('Overview')}</span>
          <kbd>Esc</kbd>
        </button>
        <div className="rooms">
          {rooms.map((room, i) => (
            <button
              type="button"
              key={room.id}
              className={`room${focus === room.id ? ' active' : ''}`}
              onClick={() => focusRoom(room.id)}
            >
              <span className="dot" style={{ background: room.accent }} />
              <span className="name">{room.name}</span>
              {counts[room.id] ? <span className="count">{counts[room.id]}</span> : null}
              {i < 9 && <kbd>{i + 1}</kbd>}
            </button>
          ))}
        </div>
        {!DEMO && (
          <>
            <button type="button" className="room add" onClick={() => openDialog('department')}>
              <span className="dot plus">
                <Icon name="plus" size={11} strokeWidth={2.2} />
              </span>
              <span className="name">{t('Add department')}</span>
            </button>
            {/* Ready-made teams (and on phones, the way into the Library). */}
            <button type="button" className="room add" onClick={() => openLibrary()}>
              <span className="dot plus">
                <Icon name="library" size={11} strokeWidth={2.2} />
              </span>
              <span className="name">{t('Library')}</span>
            </button>
          </>
        )}
      </nav>
      {minimap && <Minimap />}
      {/* In the column, under whatever is above it: a company with many departments has a long list. */}
      {!DEMO && <GettingStarted />}
    </div>
  );
}
