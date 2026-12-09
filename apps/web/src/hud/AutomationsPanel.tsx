import { type Automation, type AutomationTrigger, describeTrigger, WEEKDAYS } from '@offivelle/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api } from '../net/api.ts';
import { closeDialog, openDialog, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { Markdown } from '../ui/Markdown.tsx';
import { Modal } from './Modal.tsx';

const when = (ts?: number) =>
  ts
    ? new Date(ts).toLocaleString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

/** The weekday choices' names (WEEKDAYS keeps the values). */
const DAY_NAMES: Record<(typeof WEEKDAYS)[number], string> = {
  sun: tx('Sun'),
  mon: tx('Mon'),
  tue: tx('Tue'),
  wed: tx('Wed'),
  thu: tx('Thu'),
  fri: tx('Fri'),
  sat: tx('Sat'),
};

/** The approved script files (and where to drop files / call it), loaded on demand. */
export function AutomationFiles({ id }: { id: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.automation>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .automation(id)
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, [id]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">{t('Loading the script…')}</p>;
  return (
    <div className="auto-files">
      {data.inbox && (
        <p className="hint">
          {tr('Drop files into {folder} — each one starts a run.', { folder: <code>{data.inbox}</code> })}
        </p>
      )}
      {data.webhook && (
        <p className="hint">
          {tr('Its private web address (POST): {url}', { url: <code>{data.webhook}</code> })}{' '}
          <button
            type="button"
            className="link"
            onClick={() => void navigator.clipboard?.writeText(data.webhook ?? '')}
          >
            {t('Copy')}
          </button>
        </p>
      )}
      {data.files.map((f) => (
        <details key={f.path} open={data.files.length === 1}>
          <summary>
            <code>{f.path}</code>
          </summary>
          <pre className="script">{f.content}</pre>
        </details>
      ))}
    </div>
  );
}

function TriggerEditor({ a }: { a: Automation }) {
  const trig = a.trigger;
  if (trig.kind !== 'schedule') return <span>{describeTrigger(trig)}</span>;
  const save = (next: AutomationTrigger) => void api.updateAutomation(a.id, { trigger: next });
  return (
    <span className="trigger-edit">
      <select
        value={trig.every}
        onChange={(e) => save({ ...trig, every: e.target.value as typeof trig.every })}
      >
        <option value="hour">{t('Every hour')}</option>
        <option value="day">{t('Every day')}</option>
        <option value="week">{t('Every week')}</option>
        <option value="month">{t('Every month')}</option>
      </select>
      {trig.every === 'week' && (
        <select
          value={trig.weekday ?? 'mon'}
          onChange={(e) => save({ ...trig, weekday: e.target.value as (typeof WEEKDAYS)[number] })}
        >
          {WEEKDAYS.map((d) => (
            <option key={d} value={d}>
              {t(DAY_NAMES[d])}
            </option>
          ))}
        </select>
      )}
      {trig.every === 'month' && (
        <select value={trig.day ?? 1} onChange={(e) => save({ ...trig, day: Number(e.target.value) })}>
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {t('day {d}', { d })}
            </option>
          ))}
        </select>
      )}
      {trig.every !== 'hour' && (
        <input
          type="time"
          defaultValue={trig.at?.padStart(5, '0')}
          onBlur={(e) => e.target.value && save({ ...trig, at: e.target.value })}
        />
      )}
    </span>
  );
}

function AutomationRow({ a }: { a: Automation }) {
  const agents = useStore(worldStore, (s) => s.world.agents);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const act = (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    fn()
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  const last = a.lastRun;
  return (
    <li className={`auto-row ${a.status}`}>
      <div className="auto-head">
        <span className={`tag ${a.status}`}>
          {a.status === 'on' ? t('On') : a.status === 'paused' ? t('Paused') : a.status}
        </span>
        <strong>{a.name}</strong>
        <span className="muted">{t('by {name}', { name: agents[a.agentId]?.name ?? a.agentId })}</span>
      </div>
      <p className="auto-desc">{a.description}</p>
      <div className="auto-facts muted">
        <TriggerEditor a={a} />
        {a.status === 'on' && a.nextAt && <span>· {t('next {time}', { time: when(a.nextAt) })}</span>}
        <span>· {tp(a.runs, '{n} run, no AI', '{n} runs, no AI')}</span>
        {a.internet && <span>· {t('uses the internet')}</span>}
      </div>
      {a.pausedWhy && <p className="error">{a.pausedWhy}</p>}
      {last && (
        <div className={`auto-last ${last.ok ? 'ok' : 'bad'}`}>
          <Icon name={last.ok ? 'done' : 'error'} size={14} className={last.ok ? 'i-good' : 'i-bad'} />{' '}
          {when(last.at)} · {t('{s} s', { s: (last.ms / 1000).toFixed(1) })}
          {last.note && (
            <button
              type="button"
              className="link"
              onClick={() =>
                api
                  .vaultNote(last.note as string)
                  .then((n) => setNote(n.text))
                  .catch((e: Error) => setError(e.message))
              }
            >
              {t('Open result')}
            </button>
          )}
          {!last.ok && last.preview && <pre className="tool-cmd">{last.preview}</pre>}
        </div>
      )}
      {note && (
        <div className="markdown auto-note">
          <Markdown>{note.replace(/^---\n[\s\S]*?\n---\n/, '')}</Markdown>
        </div>
      )}
      <div className="auto-actions">
        <button
          type="button"
          className="btn small primary"
          disabled={busy || a.status === 'proposed'}
          onClick={() => act(() => api.runAutomation(a.id))}
        >
          {busy ? t('Running…') : t('Run now')}
        </button>
        {a.status === 'on' && (
          <button
            type="button"
            className="btn small"
            onClick={() => act(() => api.updateAutomation(a.id, { status: 'paused' }))}
          >
            {t('Pause')}
          </button>
        )}
        {a.status === 'paused' && (
          <button
            type="button"
            className="btn small"
            onClick={() => act(() => api.updateAutomation(a.id, { status: 'on' }))}
          >
            {t('Turn on')}
          </button>
        )}
        <select
          value={a.notify}
          onChange={(e) =>
            act(() => api.updateAutomation(a.id, { notify: e.target.value as Automation['notify'] }))
          }
          title={t('When to tell you (activity feed and phone)')}
        >
          <option value="always">{t('Tell me every run')}</option>
          <option value="failures">{t('Only when it fails')}</option>
        </select>
        <button type="button" className="btn small ghost" onClick={() => setOpen(!open)}>
          {open ? t('Hide script') : t('Script')}
        </button>
        <button
          type="button"
          className="btn small ghost danger"
          onClick={() =>
            window.confirm(t('Delete “{name}”?', { name: a.name })) && act(() => api.deleteAutomation(a.id))
          }
        >
          {t('Delete')}
        </button>
      </div>
      {open && <AutomationFiles id={a.id} />}
      {error && <p className="error">{error}</p>}
    </li>
  );
}

/** Work that repeats, done by scripts with no AI: what runs, when, and how it went. */
export function AutomationsPanel() {
  const automations = useStore(worldStore, (s) => s.world.automations);
  const list = useMemo(
    () =>
      Object.values(automations)
        .filter((a) => a.status === 'on' || a.status === 'paused')
        .sort((a, b) => a.createdAt - b.createdAt),
    [automations],
  );
  const proposed = Object.values(automations).filter((a) => a.status === 'proposed').length;
  return (
    <Modal help="automations" title={t('Automations')} icon="automations" onClose={closeDialog} wide>
      <div className="work automations">
        <p className="lead">
          {tr(
            'Work your agents did once, repeated by a small script — on a schedule, when a file arrives, or when a web address is called. {free} Each script runs in a box (only its own folder, no logins, no internet unless allowed) and its results go to your company memory.',
            { free: <b>{t('No AI runs, so it costs nothing.')}</b> },
          )}
        </p>
        {proposed > 0 && (
          <p className="hint">
            {tr(tp(proposed, '{n} waiting for your OK — {review}.', '{n} waiting for your OK — {review}.'), {
              review: (
                <button type="button" className="link" onClick={() => openDialog('approvals')}>
                  {t('review in Approvals')}
                </button>
              ),
            })}
          </p>
        )}
        {list.length === 0 ? (
          <p className="hint">
            {tr(
              'None yet. Open a finished task and press {button}, or ask any agent with the Workspace ability: “make this a weekly automation”.',
              { button: <b>{t('Make it repeat')}</b> },
            )}
          </p>
        ) : (
          <ul className="auto-list">
            {list.map((a) => (
              <AutomationRow key={a.id} a={a} />
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
