import { useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp, tx } from '../i18n/index.ts';
import { api } from '../net/api.ts';
import { useSystemInfo } from '../net/useSystem.ts';
import { closeDialog, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { Modal } from './Modal.tsx';

type Data = Awaited<ReturnType<typeof api.decisions>>;

const MODES = {
  off: tx('Off'),
  shadow: tx('Shadow — watches and logs, never acts'),
  active: tx('Active — may make things stricter'),
} as const;

/**
 * System 1: a small local model that makes quick yes/no calls beside the agents' big models —
 * a second opinion on commands, and "is this task really done?". Rate its answers here to see
 * how far it can be trusted before switching it on.
 */
export function System1Panel() {
  const company = useStore(worldStore, (s) => s.world.company);
  const info = useSystemInfo();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useStore(worldStore, (s) => s.world.seq);
  const load = useCallback(
    () =>
      api
        .decisions()
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void seq;
    void load();
  }, [seq, load]);

  const mode = company.system1 ?? 'off';
  const local = info?.ollama;
  const stats = data?.stats;
  const accuracy = stats?.rated ? Math.round((stats.agreed / stats.rated) * 100) : null;

  return (
    <Modal title={t('System 1 — fast local decisions')} icon="system1" onClose={closeDialog} wide>
      <div className="work">
        <p className="hint">
          {t(
            'A small model on this Mac (via Ollama) makes quick calls beside your agents: a second opinion on commands before they run, and “is this task really done?”. Free and offline. It can only make Offivelle Bots stricter — send a command to you, or keep a task from counting as done — never allow more.',
          )}
        </p>
        <div className="row system1-settings">
          <label>
            {t('Mode')}
            <select
              value={mode}
              onChange={(e) => void api.updateCompany({ system1: e.target.value as keyof typeof MODES })}
            >
              {(Object.keys(MODES) as Array<keyof typeof MODES>).map((m) => (
                <option key={m} value={m}>
                  {t(MODES[m])}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Model')}
            <select
              value={company.system1Model ?? ''}
              onChange={(e) => void api.updateCompany({ system1Model: e.target.value })}
            >
              <option value="">{t('Best installed')}</option>
              {local?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {m.size ? ` · ${m.size}` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {local && !local.running && (
          <p className="error">{t("Ollama isn't running — open the Ollama app.")}</p>
        )}
        {stats && (
          <p className="facts">
            {tp(stats.total, '{n} decision', '{n} decisions')} ·{' '}
            {t('average {s} s', { s: (stats.avgMs / 1000).toFixed(1) })} ·{' '}
            {accuracy === null
              ? t('rate some below to see how often it is right')
              : t('you agreed with {pct}% of {n} rated', { pct: accuracy, n: stats.rated })}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <ul className="decision-list">
          {data?.decisions.length === 0 && (
            <li className="muted">{t('No decisions yet. Switch to Shadow and let your agents work.')}</li>
          )}
          {data?.decisions.map((d) => (
            <li key={d.id} className={`decision ${d.choice}`}>
              <span className={`tag ${d.choice === 'risky' || d.choice === 'not_done' ? 'failed' : 'done'}`}>
                {d.kind === 'risk' ? t('command') : t('task done?')} · {d.choice.replace('_', ' ')}{' '}
                {Math.round(d.confidence * 100)}%
              </span>
              <code className="subject">{d.subject}</code>
              {d.reason && <span className="muted reason">{d.reason}</span>}
              <span className="rate">
                <button
                  type="button"
                  className={`btn small${d.agree === true ? ' on' : ''}`}
                  title={t('It got this right')}
                  aria-label={t('It got this right')}
                  onClick={() => api.rateDecision(d.id, true).then(load)}
                >
                  <Icon name="up" size={14} />
                </button>
                <button
                  type="button"
                  className={`btn small${d.agree === false ? ' on' : ''}`}
                  title={t('It got this wrong')}
                  aria-label={t('It got this wrong')}
                  onClick={() => api.rateDecision(d.id, false).then(load)}
                >
                  <Icon name="down" size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
