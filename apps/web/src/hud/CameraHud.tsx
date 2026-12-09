import { type CSSProperties, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { settingsStore } from '../state/settings.ts';
import { type CameraMode, setCamera, worldStore } from '../state/worldStore.ts';
import { Icon, type IconName } from '../ui/icons.tsx';
import { statusColor } from './format.ts';

const MODES: { id: CameraMode; icon: IconName; label: string; tip: string }[] = [
  { id: 'free', icon: 'free', label: tx('Free'), tip: tx('Free camera: you move around (Esc)') },
  {
    id: 'follow',
    icon: 'follow',
    label: tx('Follow'),
    tip: tx('Follow: the camera stays with one person (F)'),
  },
  { id: 'tour', icon: 'tour', label: tx('Tour'), tip: tx('Tour: the camera goes where the action is (T)') },
];

/** Free, Follow or Tour, bottom right. */
function CameraModes() {
  const camera = useStore(worldStore, (s) => s.camera);
  const card = useStore(worldStore, (s) => s.selectedAgentId !== null);
  return (
    <div className={`camera-dock glass${card ? ' with-card' : ''}`}>
      <fieldset className="seg" aria-label={t('Camera')}>
        {MODES.map((m) => (
          <button
            type="button"
            key={m.id}
            className="camera-mode"
            aria-pressed={camera === m.id}
            aria-label={t(m.label)}
            title={t(m.tip)}
            onClick={() => setCamera(m.id)}
          >
            <Icon name={m.icon} size={14} />
            <span className="camera-label">{t(m.label)}</span>
          </button>
        ))}
      </fieldset>
    </div>
  );
}

/** "Following Ava · Esc to stop" under the top bar — or, with nobody picked yet, how to pick. */
function FollowPill() {
  const following = useStore(worldStore, (s) => s.camera === 'follow');
  const name = useStore(worldStore, (s) =>
    s.selectedAgentId ? s.world.agents[s.selectedAgentId]?.name : undefined,
  );
  const color = useStore(worldStore, (s) => {
    const a = s.selectedAgentId ? s.world.agents[s.selectedAgentId] : undefined;
    return a ? statusColor(a) : undefined;
  });
  if (!following) return null;
  return (
    <div className={`camera-pill glass${name ? ' with-card' : ''}`} role="status">
      {name ? (
        <>
          <span className="camera-pill-dot" style={{ background: color }} />
          <span>{tr('Following {name}', { name: <b>{name}</b> })}</span>
          <span className="camera-pill-hint">{t('· Esc to stop')}</span>
        </>
      ) : (
        <>
          <Icon name="follow" size={14} />
          <span>{t('Click someone to follow')}</span>
          <span className="camera-pill-hint">{t('· Esc to cancel')}</span>
        </>
      )}
      <button
        type="button"
        className="btn icon small ghost"
        aria-label={name ? t('Stop following') : t('Cancel')}
        onClick={() => setCamera('free')}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** How far the top of the activity feed is from the bottom of the window, so the caption sits above it. */
function useFeedTop(): number {
  const shown = useStore(settingsStore, (s) => s.showFeed);
  const [above, setAbove] = useState(0);
  useEffect(() => {
    const feed = shown ? document.querySelector<HTMLElement>('.feed') : null;
    if (!feed) {
      setAbove(0);
      return;
    }
    const measure = () => {
      const r = feed.getBoundingClientRect();
      setAbove(r.height ? window.innerHeight - r.top : 0);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(feed);
    window.addEventListener('resize', measure);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [shown]);
  return above;
}

/** The Tour's lower third: who is on screen and what they're doing (Settings → World → Camera). */
function TourCaption() {
  const caption = useStore(worldStore, (s) => (s.camera === 'tour' ? s.caption : null));
  const on = useStore(settingsStore, (s) => s.captions);
  const above = useFeedTop();
  if (!on || !caption) return null;
  return (
    <div
      // A new subject fades in afresh; news about the same one updates in place.
      key={caption.agentId ?? caption.text}
      className={`lower-third glass tone-${caption.tone}`}
      style={{ '--above': `${above}px` } as CSSProperties}
      role="status"
    >
      <strong className="lower-third-title">{caption.text}</strong>
      {caption.detail && <span className="lower-third-detail">{caption.detail}</span>}
    </div>
  );
}

/** The camera's controls and what it is showing: modes, the Follow pill, the Tour's caption. */
export function CameraHud() {
  return (
    <>
      <CameraModes />
      <FollowPill />
      <TourCaption />
    </>
  );
}
