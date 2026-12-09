import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import { openDialog, selectAgent, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { STEPS, load as setupWhere } from './onboarding/Onboarding.tsx';

const KEY = 'mw-getting-started';

function readFlags(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** Remember that the owner did something only the browser sees (opened a panel). */
export function markStarted(step: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readFlags(), [step]: true }));
    window.dispatchEvent(new Event(KEY));
  } catch {
    // private window: the checklist simply won't remember
  }
}

/** First steps for a new owner; ticks itself off from what really happened in the world. */
export function GettingStarted() {
  const [flags, setFlags] = useState(readFlags);
  useEffect(() => {
    const on = () => setFlags(readFlags());
    window.addEventListener(KEY, on);
    return () => window.removeEventListener(KEY, on);
  }, []);
  const world = useStore(worldStore, (s) => s.live?.world ?? s.world);
  const dialog = useStore(worldStore, (s) => s.dialog);
  useEffect(() => {
    if (dialog === 'vault') markStarted('vault');
  }, [dialog]);

  const ceo = Object.values(world.agents).find((a) => a.positionId === 'ceo');
  const hired =
    Object.values(world.agents).filter((a) => a.kind === 'managed' && a.positionId !== 'ceo').length > 0;
  const steps = [
    {
      id: 'company',
      label: t('Tell your team what you do'),
      done: !!world.company.mission,
      go: () => openDialog(world.company.onboarded ? 'company' : 'onboarding'),
    },
    {
      id: 'task',
      label: t('Get your first finished work'),
      // Finished, not just started: the first real result is the point.
      done: Object.values(world.tasks).some((t) => t.status === 'done'),
      go: () => openDialog(world.company.onboarded ? 'tasks' : 'onboarding'),
    },
    {
      id: 'hello',
      label: ceo
        ? t('Give {name} a goal for this week', { name: ceo.name })
        : t('Give your CEO a goal for this week'),
      done: !!flags.hello,
      go: () => ceo && selectAgent(ceo.id),
    },
    { id: 'vault', label: t('Open company memory'), done: !!flags.vault, go: () => openDialog('vault') },
    { id: 'hire', label: t('Approve a hire'), done: hired, go: () => openDialog('approvals') },
  ];
  const left = steps.filter((s) => !s.done).length;
  // Until the company is set up this list is the way back into setup, so it can't be put away.
  if (world.company.onboarded && (flags.dismissed || left === 0)) return null;
  // Setup paused ("Finish later" or closed): one clear button back to the step it stopped at.
  const paused = !world.company.onboarded;
  const at = Math.max(
    0,
    STEPS.findIndex(([s]) => s === setupWhere().step),
  );
  return (
    <aside className="getting-started glass" aria-label={t('Getting started')}>
      <header>
        <strong>{t('Getting started')}</strong>
        <span className="muted">
          {steps.length - left}/{steps.length}
        </span>
        {!paused && (
          <button
            type="button"
            className="btn ghost icon small"
            onClick={() => markStarted('dismissed')}
            aria-label={t('Hide')}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </header>
      {paused && (
        <button
          type="button"
          className="btn primary small continue-setup"
          onClick={() => openDialog('onboarding')}
        >
          {t('Continue setup (step {n} of {total})', { n: at + 1, total: STEPS.length })}
        </button>
      )}
      <ol>
        {steps.map((s) => (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <button type="button" onClick={s.go} disabled={s.done}>
              <span className={`tick${s.done ? ' done' : ''}`}>
                {s.done && <Icon name="check" size={11} strokeWidth={3} />}
              </span>{' '}
              {s.label}
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
