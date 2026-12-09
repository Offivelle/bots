import type { Briefing as BriefingData } from '@offivelle/protocol';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { t, tp } from '../i18n/index.ts';
import { loadingStore } from '../state/loading.ts';
import { say } from '../state/reactions.ts';
import { settingsStore } from '../state/settings.ts';
import { focusRoom, openDialog, selectAgent, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { lookFor, portraitUrl, usePeople } from '../world/people.ts';

/**
 * The morning briefing: on the first visit of the day (or after hours away), the CEO greets the
 * owner and sums up what happened since — finished work, what failed, questions, requests
 * waiting, new people. Read from the event log by the daemon: no AI, no tokens.
 */

const VISIT_KEY = 'mw-visit';
/** Away at least this long (or since yesterday) before a briefing is worth it. */
const AWAY_MS = 6 * 3600_000;

interface Visit {
  seq: number;
  at: number;
}

function readVisit(): Visit | null {
  try {
    const v = JSON.parse(localStorage.getItem(VISIT_KEY) ?? 'null') as Visit | null;
    return v && typeof v.seq === 'number' && typeof v.at === 'number' ? v : null;
  } catch {
    return null;
  }
}

/** The last visit, read once as the page opens (before this visit is saved over it). */
const previousVisit = readVisit();

/** Remembers how far the owner has seen: every minute while open, and when they leave. */
function trackVisits(): () => void {
  const save = () => {
    const s = worldStore.getState();
    const seq = (s.live ?? s).world.seq;
    if (s.connection !== 'live' || seq === 0) return;
    try {
      localStorage.setItem(VISIT_KEY, JSON.stringify({ seq, at: Date.now() } satisfies Visit));
    } catch {
      // private window: every visit is a first visit
    }
  };
  const timer = setInterval(save, 60_000);
  const hidden = () => document.visibilityState === 'hidden' && save();
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', save);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', hidden);
    window.removeEventListener('pagehide', save);
  };
}

export const briefingStore = createStore<{ data: BriefingData | null; error: string | null }>(() => ({
  data: null,
  error: null,
}));

const worth = (b: BriefingData) =>
  b.doneCount + b.failedCount + b.questions.length + b.hired.length + b.waiting > 0;

function ceo() {
  return Object.values(worldStore.getState().world.agents).find((a) => a.positionId === 'ceo');
}

/** Opens the briefing: since a seq (the last visit), or for the last few hours (from the CEO card). */
export async function openBriefing(
  from: { since: number } | { hours: number },
  quiet = false,
): Promise<void> {
  const q = 'since' in from ? `since=${from.since}` : `hours=${from.hours}`;
  try {
    const res = await fetch(`/v1/briefing?${q}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(t('couldn’t read what happened ({status})', { status: String(res.status) }));
    const data = (await res.json()) as BriefingData;
    if (quiet && !worth(data)) return;
    briefingStore.setState({ data, error: null });
    const boss = ceo();
    selectAgent(null);
    if (boss) {
      focusRoom(boss.homeRoomId);
      say(boss.id, t('{greeting}! Here’s what happened while you were away.', { greeting: greeting() }), {
        wave: true,
      });
    }
  } catch (err) {
    if (!quiet) briefingStore.setState({ data: null, error: (err as Error).message });
  }
}

const close = () => briefingStore.setState({ data: null, error: null });

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 5 ? t('Hello') : h < 12 ? t('Good morning') : h < 18 ? t('Good afternoon') : t('Good evening');
}

/** "yesterday, 6:40 PM", "this morning, 8:05 AM", "Monday, 9:12 AM". */
function when(ts: number, now = new Date()): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 864e5);
  if (days === 0)
    return d.getHours() < 12 ? t('this morning, {time}', { time }) : t('earlier today, {time}', { time });
  if (days === 1) return t('yesterday, {time}', { time });
  if (days < 7) return `${d.toLocaleDateString(undefined, { weekday: 'long' })}, ${time}`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
}

/** Decides once per page load whether to greet the owner, and keeps the visit up to date. */
export function MorningBriefing() {
  const shown = useStore(loadingStore, (s) => s.officeShown);
  useEffect(() => trackVisits(), []);
  useEffect(() => {
    if (!shown) return;
    const previous = previousVisit;
    let done = false;
    const decide = () => {
      const s = worldStore.getState();
      if (done || s.connection !== 'live' || s.replay || s.world.seq === 0) return;
      done = true;
      unsubscribe();
      if (!settingsStore.getState().briefing || !s.world.company.onboarded || s.dialog) return;
      if (!previous || previous.seq >= s.world.seq) return;
      const startOfDay = new Date().setHours(0, 0, 0, 0);
      if (previous.at >= startOfDay && Date.now() - previous.at < AWAY_MS) return;
      void openBriefing({ since: previous.seq }, true);
    };
    const unsubscribe = worldStore.subscribe(decide);
    decide();
    return unsubscribe;
  }, [shown]);
  return <BriefingCard />;
}

function BriefingCard() {
  const { data, error } = useStore(briefingStore);
  const people = usePeople();
  const boss = useStore(worldStore, (s) => Object.values(s.world.agents).find((a) => a.positionId === 'ceo'));
  if (!data && !error) return null;
  const look = boss ? lookFor(boss.id, boss.appearance, people) : null;
  const portrait = look && people.find((p) => p.id === look)?.portrait ? look : null;
  return (
    <aside className="card glass briefing" aria-label={t('Briefing')}>
      <header>
        <div className="avatar">
          {portrait ? <img src={portraitUrl(portrait)} alt="" /> : (boss?.name.slice(0, 1) ?? '·')}
        </div>
        <div className="title">
          <h2>{greeting()}</h2>
          <p>
            {boss ? `${boss.name} · ` : ''}
            {data?.sinceAt ? t('since {when}', { when: when(data.sinceAt) }) : t('nothing new yet')}
          </p>
        </div>
        <button type="button" className="btn icon small" onClick={close} aria-label={t('Close')}>
          <Icon name="close" size={15} />
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      {data && (
        <div className="brief-body">
          {data.waiting > 0 && (
            <section className="brief-row attention">
              <Icon name="wait" size={16} />
              <span className="brief-text">
                {tp(data.waiting, '{n} request need your OK', '{n} requests need your OK')}
              </span>
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  openDialog('approvals');
                  close();
                }}
              >
                {t('Review')}
              </button>
            </section>
          )}
          {data.questions.map((q) => (
            <section key={q.agentId} className="brief-row">
              <Icon name="question" size={16} />
              <span className="brief-text">
                <b>{t('{name} asks:', { name: q.name })}</b> {q.text}
              </span>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  selectAgent(q.agentId);
                  close();
                }}
              >
                {t('Answer')}
              </button>
            </section>
          ))}
          {data.doneCount > 0 && (
            <section className="brief-list">
              <h3 className="brief-head">
                <Icon name="done" size={14} /> {tp(data.doneCount, '{n} task finished', '{n} tasks finished')}
              </h3>
              <ul className="brief-items">
                {data.done.map((t) => (
                  <li key={t.taskId}>
                    <b>{t.name}</b> — {t.title}
                    {t.result && <small className="brief-result">{t.result}</small>}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="link"
                onClick={() => {
                  openDialog('tasks');
                  close();
                }}
              >
                {data.doneCount > data.done.length
                  ? t('See all {n}', { n: data.doneCount })
                  : t('See the work')}
              </button>
            </section>
          )}
          {data.failedCount > 0 && (
            <section className="brief-list">
              <h3 className="brief-head">
                <Icon name="error" size={14} />{' '}
                {tp(data.failedCount, '{n} task didn’t finish', '{n} tasks didn’t finish')}
              </h3>
              <ul className="brief-items">
                {data.failed.map((t) => (
                  <li key={t.taskId}>
                    <b>{t.name}</b> — {t.title}
                    {t.result && <small className="brief-result">{t.result}</small>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.hired.length > 0 && (
            <p className="brief-note">
              <Icon name="hire" size={14} />{' '}
              {t('New on the team: {names}', {
                names: data.hired.map((h) => `${h.name}${h.role ? ` (${h.role})` : ''}`).join(', '),
              })}
            </p>
          )}
          {data.busiest && (
            <p className="brief-note">
              <Icon name="celebrate" size={14} />{' '}
              {tp(
                data.busiest.turns,
                'Busiest: {name} ({n} turn of work)',
                'Busiest: {name} ({n} turns of work)',
                {
                  name: data.busiest.name,
                },
              )}
            </p>
          )}
          {!worth(data) && <p className="brief-note">{t('All quiet — nothing new since then.')}</p>}
        </div>
      )}
      <footer className="brief-actions">
        {boss && (
          <button
            type="button"
            className="btn small"
            onClick={() => {
              selectAgent(boss.id);
              close();
            }}
          >
            <Icon name="talk" size={14} /> {t('Talk to {name}', { name: boss.name })}
          </button>
        )}
        <button type="button" className="btn small primary" onClick={close}>
          {t('Thanks')}
        </button>
      </footer>
    </aside>
  );
}
