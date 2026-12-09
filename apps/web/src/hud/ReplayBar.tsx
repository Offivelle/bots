import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import {
  playReplay,
  replayDensity,
  replayTime,
  seekReplay,
  setReplaySpeed,
  startReplay,
  stopReplay,
} from '../state/replay.ts';
import { worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';

const SPEEDS = [1, 4, 8, 32, 120];
const BUCKETS = 120;

export function replayButtonClick(): void {
  void startReplay().catch((e: Error) => window.alert(e.message));
}

/** The timeline: scrub through everything that happened, or play it back fast. */
export function ReplayBar() {
  const replay = useStore(worldStore, (s) => s.replay);
  const [density, setDensity] = useState<ReturnType<typeof replayDensity>>([]);

  useEffect(() => {
    document.body.classList.toggle('replaying', !!replay);
    return () => document.body.classList.remove('replaying');
  }, [replay]);

  const loaded = !!replay && !replay.loading;
  useEffect(() => {
    if (loaded) setDensity(replayDensity(BUCKETS));
  }, [loaded]);

  useEffect(() => {
    if (!replay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopReplay();
      if (e.key === ' ' && (e.target as HTMLElement).tagName !== 'INPUT') {
        e.preventDefault();
        playReplay(!worldStore.getState().replay?.playing);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replay]);

  const peak = useMemo(() => Math.max(1, ...density.map((d) => d.work + d.talk + d.alert)), [density]);
  if (!replay) return null;
  const ts = replayTime(replay.seq);
  const at = ts ? new Date(ts) : null;

  return (
    <>
      <div className="replay-badge">{t('REPLAY')}</div>
      <section className="replay-bar glass" aria-label={t('Replay timeline')}>
        {replay.loading ? (
          <span className="muted">{t('Loading the history…')}</span>
        ) : (
          <>
            <button
              type="button"
              className="btn small"
              onClick={() => playReplay(!replay.playing)}
              aria-label={replay.playing ? t('Pause') : t('Play')}
            >
              <Icon name={replay.playing ? 'pause' : 'play'} size={14} />
            </button>
            <select
              value={replay.speed}
              onChange={(e) => setReplaySpeed(Number(e.target.value))}
              aria-label={t('Speed')}
              className="speed"
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
            <div className="track">
              <div className="density" aria-hidden>
                {density.map((d, i) => {
                  const total = d.work + d.talk + d.alert;
                  return (
                    <i
                      // biome-ignore lint/suspicious/noArrayIndexKey: fixed buckets
                      key={i}
                      className={d.alert ? 'alert' : d.talk > d.work ? 'talk' : 'work'}
                      style={{ height: `${Math.max(total ? 12 : 0, (total / peak) * 100)}%` }}
                    />
                  );
                })}
              </div>
              <input
                type="range"
                min={replay.first}
                max={replay.last}
                value={replay.seq}
                onChange={(e) => {
                  playReplay(false);
                  seekReplay(Number(e.target.value));
                }}
                aria-label={t('When')}
              />
            </div>
            <time className="when">
              {at
                ? `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                : '—'}
            </time>
          </>
        )}
        <button type="button" className="btn primary small" onClick={stopReplay}>
          {t('Back to live')}
        </button>
      </section>
    </>
  );
}
