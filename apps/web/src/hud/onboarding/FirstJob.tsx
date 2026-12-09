import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { tr } from '../../i18n/rich.tsx';
import { openDialog, selectAgent, worldStore } from '../../state/worldStore.ts';
import { Modal } from '../Modal.tsx';
import './onboarding.css';
import { Icon } from '../../ui/icons.tsx';
import { Markdown } from '../../ui/Markdown.tsx';

const KEY = 'mw-first-job';

interface Tracked {
  taskId: string;
  startedAt: number;
}

function read(): Tracked | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Tracked | null;
  } catch {
    return null;
  }
}

function write(value: Tracked | null) {
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
  } catch {
    // private window
  }
  window.dispatchEvent(new Event(KEY));
}

/** Follow the owner's first job: a progress card while the CEO works, a celebration when done. */
export function startFirstJob(taskId: string): void {
  write({ taskId, startedAt: Date.now() });
}

function mmss(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Shown over the world after the first-run screens (and for "another job"). */
export function FirstJob() {
  const [tracked, setTracked] = useState<Tracked | null>(read);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const on = () => setTracked(read());
    window.addEventListener(KEY, on);
    return () => window.removeEventListener(KEY, on);
  }, []);
  const task = useStore(worldStore, (s) => (tracked ? s.world.tasks[tracked.taskId] : undefined));
  const ceo = useStore(worldStore, (s) =>
    task
      ? s.world.agents[task.assigneeId]
      : Object.values(s.world.agents).find((a) => a.positionId === 'ceo'),
  );
  const running = task?.status === 'queued' || task?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!tracked || !task) return null;
  const close = () => write(null);
  const took = mmss((task.status === 'done' ? task.updatedAt : now) - tracked.startedAt);

  if (running)
    return (
      <div className="first-job glass" role="status">
        <span className="pulse" aria-hidden />
        <div>
          <strong>
            {ceo
              ? t('{name} is working on “{task}”', { name: ceo.name, task: task.title })
              : t('Your CEO is working on “{task}”', { task: task.title })}
          </strong>
          <span className="hint">
            {took} · {ceo?.lastText ? ceo.lastText.slice(0, 90) : t('thinking…')}
          </span>
        </div>
      </div>
    );

  if (task.status === 'failed')
    return (
      <div className="first-job glass failed" role="status">
        <div>
          <strong>{t("That job didn't finish")}</strong>
          <span className="hint">{task.result?.slice(0, 200)}</span>
        </div>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            close();
            openDialog('brains');
          }}
        >
          {t('Check your brain')}
        </button>
        <button type="button" className="btn icon small ghost" onClick={close} aria-label={t('Close')}>
          <Icon name="close" size={14} />
        </button>
      </div>
    );

  if (task.status !== 'done') return null;
  return (
    <Modal title={t("Your team's first work is done")} icon="celebrate" onClose={close} wide>
      <div className="confetti" aria-hidden>
        {Array.from({ length: 18 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: decorative, fixed list
          <i key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i % 6) * 0.12}s` }} />
        ))}
      </div>
      <p className="lead">
        {ceo
          ? tr("{name} finished {task} in {time}. It's also saved in your company memory.", {
              name: ceo.name,
              task: <strong>{task.title}</strong>,
              time: took,
            })
          : tr("Your CEO finished {task} in {time}. It's also saved in your company memory.", {
              task: <strong>{task.title}</strong>,
              time: took,
            })}
      </p>
      <div className="brief markdown first-result">
        <Markdown>{task.result ?? ''}</Markdown>
      </div>
      <footer className="row-end">
        <button
          type="button"
          className="btn"
          onClick={() => void navigator.clipboard?.writeText(task.result ?? '')}
        >
          {t('Copy')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            close();
            openDialog('vault');
          }}
        >
          {t('Open company memory')}
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            close();
            if (ceo) selectAgent(ceo.id);
          }}
        >
          {ceo ? t('Talk to {name}', { name: ceo.name }) : t('Talk to your CEO')}
        </button>
      </footer>
    </Modal>
  );
}
