import { SYSTEM_AGENT_ID } from '@offivelle/protocol';
import { useState } from 'react';
import { useStore } from 'zustand';
import { DEMO } from '../demo/mode.ts';
import { t } from '../i18n/index.ts';
import { settingsStore } from '../state/settings.ts';
import { selectAgent, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { clock, describeEvent, foldRepeats, isFeedWorthy } from './format.ts';
import { replayButtonClick } from './ReplayBar.tsx';

/** The activity ticker: everything every agent does, newest at the bottom. */
export function Feed() {
  const [open, setOpen] = useState(false);
  const feed = useStore(worldStore, (s) => s.feed);
  const agents = useStore(worldStore, (s) => s.world.agents);
  const replaying = useStore(worldStore, (s) => !!s.replay);
  const visible = useStore(settingsStore, (s) => s.showFeed);
  const lines = feed.filter(isFeedWorthy).map((ev) => ({ ev, d: describeEvent(ev) }));
  const shown = foldRepeats(lines, ({ ev, d }) => `${ev.agentId}\n${d.text}`).slice(open ? -60 : -7);
  if (!visible) return null;

  return (
    <section className={`feed glass${open ? ' open' : ''}`} aria-label={t('Activity')}>
      <header>
        <span>{t('Activity')}</span>
        <span className="feed-tools">
          {!replaying && !DEMO && (
            <button
              type="button"
              className="btn ghost small"
              onClick={replayButtonClick}
              title={t('Replay everything that happened, on a timeline')}
            >
              <Icon name="replay" size={14} /> {t('Replay')}
            </button>
          )}
          <button type="button" className="btn ghost small" onClick={() => setOpen((v) => !v)}>
            {open ? t('Collapse') : t('Expand')}
          </button>
        </span>
      </header>
      <ol>
        {shown.length === 0 && <li className="empty">{t('Waiting for the first event…')}</li>}
        {shown.map(({ item: { ev, d }, times }) => {
          const name = ev.agentId === SYSTEM_AGENT_ID ? t('World') : (agents[ev.agentId]?.name ?? ev.agentId);
          return (
            <li key={ev.seq} className={d.tone ?? ''}>
              <time>{clock(ev.ts)}</time>
              <button type="button" className="who" onClick={() => selectAgent(ev.agentId)}>
                {name}
              </button>
              <span className={`icon${d.tone ? ` i-${d.tone}` : ''}`}>
                <Icon name={d.icon} size={14} />
              </span>
              <span className="text">
                {d.text}
                {times > 1 && <span className="muted"> ×{times}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
