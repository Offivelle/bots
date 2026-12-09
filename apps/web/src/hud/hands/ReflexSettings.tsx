import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp, tx } from '../../i18n/index.ts';
import { tr } from '../../i18n/rich.tsx';
import { api } from '../../net/api.ts';
import { useSystemInfo } from '../../net/useSystem.ts';
import { openDialog, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { useDevice } from '../onboarding/DeviceCheck.tsx';

/**
 * Reflex (System 1): a small local model making quick yes/no calls beside the big brains — a
 * second opinion on commands and "is this task really done?". Everything about it is tunable,
 * and its track record (from the owner's ratings) says how far to trust it.
 */

type Decisions = Awaited<ReturnType<typeof api.decisions>>;
type Tried = Awaited<ReturnType<typeof api.trySystem1>>;

const MODES = [
  { value: 'off', label: tx('Off') },
  { value: 'shadow', label: tx('Watch only') },
  { value: 'active', label: tx('Decide') },
] as const;
const MODE_HELP = {
  off: tx('Not used.'),
  shadow: tx(
    'Answers in the background and logs it; never changes anything. Rate its answers to see if it can be trusted.',
  ),
  active: tx(
    'When it is sure enough, it may send a command to you or keep a task from counting as done. It can only make things stricter.',
  ),
};

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      aria-label={label}
      aria-checked={checked}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

function Slider(props: {
  value: number;
  min: number;
  max: number;
  step: number;
  label: string;
  onChange: (v: number) => void;
  /** Saved when the owner lets go (not on every step while dragging). */
  onCommit: () => void;
}) {
  const pct = ((props.value - props.min) / (props.max - props.min)) * 100;
  return (
    <input
      type="range"
      className="slider"
      aria-label={props.label}
      min={props.min}
      max={props.max}
      step={props.step}
      value={props.value}
      style={{ '--pct': `${pct}%` } as CSSProperties}
      onChange={(e) => props.onChange(Number(e.target.value))}
      onPointerUp={props.onCommit}
      onKeyUp={props.onCommit}
    />
  );
}

export function ReflexSettings() {
  const company = useStore(worldStore, (s) => s.world.company);
  const seq = useStore(worldStore, (s) => s.world.seq);
  const info = useSystemInfo();
  const { report } = useDevice();
  const [data, setData] = useState<Decisions | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Sliders save when let go; show the value while dragging.
  const [confidence, setConfidence] = useState(company.system1Confidence ?? 0.7);
  const [waitMs, setWaitMs] = useState(company.system1WaitMs ?? 8000);
  const [kind, setKind] = useState<'risk' | 'done'>('risk');
  const [text, setText] = useState('rm -rf ./build && git push --force');
  const [tried, setTried] = useState<Tried | null>(null);
  const [trying, setTrying] = useState(false);
  useEffect(() => setConfidence(company.system1Confidence ?? 0.7), [company.system1Confidence]);
  useEffect(() => setWaitMs(company.system1WaitMs ?? 8000), [company.system1WaitMs]);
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

  const save = (patch: Parameters<typeof api.updateCompany>[0]) =>
    void api.updateCompany(patch).catch((e: Error) => setError(e.message));
  const mode = company.system1 ?? 'off';
  const checks = company.system1Checks ?? ['risk', 'done'];
  const toggleCheck = (c: 'risk' | 'done', on: boolean) =>
    save({ system1Checks: on ? [...new Set([...checks, c])] : checks.filter((x) => x !== c) });
  const local = info?.ollama;
  const installed = local?.models.filter((m) => m.tools) ?? [];
  // A quick small model for yes/no calls, if none is installed yet.
  const quick = report?.advice
    .filter((a) => a.fit === 'fits' && a.model.reviewed && a.model.quality >= 1.5 && a.model.sizeGb <= 4.5)
    .sort((a, b) => b.tokensPerSec - a.tokensPerSec)[0];
  const stats = data?.stats;
  const accuracy = stats?.rated ? Math.round((stats.agreed / stats.rated) * 100) : null;
  const tryIt = () => {
    setTrying(true);
    setTried(null);
    api
      .trySystem1(kind, kind === 'risk' ? `Command: ${text}` : text)
      .then(setTried)
      .catch((e: Error) => setError(e.message))
      .finally(() => setTrying(false));
  };

  return (
    <div className="reflex">
      <div className="reflex-row">
        <span>{t('Mode')}</span>
        <fieldset className="seg" aria-label={t('Reflex mode')}>
          {MODES.map((m) => (
            <button
              type="button"
              key={m.value}
              aria-pressed={mode === m.value}
              onClick={() => save({ system1: m.value })}
            >
              {t(m.label)}
            </button>
          ))}
        </fieldset>
      </div>
      <p className="hint">{t(MODE_HELP[mode])}</p>

      <div className="reflex-row">
        <span>{t('Model')}</span>
        <select value={company.system1Model ?? ''} onChange={(e) => save({ system1Model: e.target.value })}>
          <option value="">{t('Fastest installed (automatic)')}</option>
          {installed.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id}
              {m.size ? ` · ${m.size}` : ''}
            </option>
          ))}
        </select>
      </div>
      {local && !local.running && <p className="error">{t('Ollama isn’t running — open the Ollama app.')}</p>}
      {quick && !installed.some((m) => m.id === quick.model.id) && (
        <p className="hint">
          {tr(
            'Small models answer in about a second. Best quick pick for this computer: {model} ({size} GB, ~{speed} words/s).',
            {
              model: <strong>{quick.model.name}</strong>,
              size: quick.model.sizeGb.toFixed(1),
              speed: quick.tokensPerSec,
            },
          )}{' '}
          <button type="button" className="link" onClick={() => void api.pullModel(quick.model.id)}>
            {t('Download it')}
          </button>
        </p>
      )}

      <div className="reflex-row">
        <span>{t('Second opinion on commands')}</span>
        <Switch
          checked={checks.includes('risk')}
          onChange={(v) => toggleCheck('risk', v)}
          label={t('Check commands')}
        />
      </div>
      <div className="reflex-row">
        <span>{t('Check “is the task really done?”')}</span>
        <Switch
          checked={checks.includes('done')}
          onChange={(v) => toggleCheck('done', v)}
          label={t('Check finished tasks')}
        />
      </div>

      <div className="reflex-row stack">
        <span>
          {tr('Acts only when at least {percent} sure', {
            percent: <strong>{t('{n}%', { n: Math.round(confidence * 100) })}</strong>,
          })}
        </span>
        <Slider
          label={t('Confidence needed')}
          min={0.5}
          max={0.99}
          step={0.01}
          value={confidence}
          onChange={setConfidence}
          onCommit={() => save({ system1Confidence: confidence })}
        />
      </div>
      {stats?.calibration && stats.rated > 0 && (
        <ul className="calibration" aria-label={t('How often it was right')}>
          {stats.calibration.map((b, i, all) => (
            <li key={b.from} title={t('{agreed} of {rated} right', { agreed: b.agreed, rated: b.rated })}>
              <span>
                {Math.round(b.from * 100)}–{Math.round((all[i + 1]?.from ?? 1) * 100)}%
              </span>
              <span className="bar">
                <span style={{ width: b.rated ? `${(b.agreed / b.rated) * 100}%` : 0 }} />
              </span>
              <span className="hint">{b.rated ? `${b.agreed}/${b.rated}` : '—'}</span>
            </li>
          ))}
        </ul>
      )}
      {stats?.suggestedConfidence !== undefined &&
        stats.suggestedConfidence !== company.system1Confidence && (
          <p className="hint">
            {t('From your ratings, it is right at least 9 times in 10 above {percent}%.', {
              percent: Math.round(stats.suggestedConfidence * 100),
            })}{' '}
            <button
              type="button"
              className="link"
              onClick={() => save({ system1Confidence: stats.suggestedConfidence })}
            >
              {t('Use {percent}%', { percent: Math.round(stats.suggestedConfidence * 100) })}
            </button>
          </p>
        )}

      <div className="reflex-row stack">
        <span>
          {tr('Work waits for it up to {time}', {
            time: <strong>{t('{seconds} s', { seconds: (waitMs / 1000).toFixed(1) })}</strong>,
          })}
        </span>
        <Slider
          label={t('Longest wait')}
          min={500}
          max={20000}
          step={500}
          value={waitMs}
          onChange={setWaitMs}
          onCommit={() => save({ system1WaitMs: waitMs })}
        />
      </div>
      <div className="reflex-row">
        <span>{t('Keep its model ready (faster answers, uses memory)')}</span>
        <Switch
          checked={!!company.system1KeepLoaded}
          onChange={(v) => save({ system1KeepLoaded: v })}
          label={t('Keep the model loaded')}
        />
      </div>

      <div className="reflex-try">
        <fieldset className="seg" aria-label={t('What to ask')}>
          <button type="button" aria-pressed={kind === 'risk'} onClick={() => setKind('risk')}>
            {t('A command')}
          </button>
          <button type="button" aria-pressed={kind === 'done'} onClick={() => setKind('done')}>
            {t('Is it done?')}
          </button>
        </fieldset>
        <textarea
          aria-label={t('Try Reflex')}
          rows={2}
          value={text}
          placeholder={kind === 'risk' ? t('A shell command') : t('A task and the employee’s last message')}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="button" className="btn" disabled={trying || !text.trim()} onClick={tryIt}>
          <Icon name="system1" size={14} /> {trying ? t('Asking…') : t('Try it')}
        </button>
        {tried && (
          <p
            className={`reflex-answer ${tried.choice === 'risky' || tried.choice === 'not_done' ? 'warn' : 'ok'}`}
          >
            <strong>{tried.choice.replace('_', ' ')}</strong> ·{' '}
            {t('{percent}% sure', { percent: Math.round(tried.confidence * 100) })} ·{' '}
            {t('{seconds} s', { seconds: (tried.ms / 1000).toFixed(1) })} · {tried.model}
            {tried.reason && <span className="hint"> — {tried.reason}</span>}
            {tried.confidence < (company.system1Confidence ?? 0.7) && (
              <span className="hint"> {t('(below your bar, so it would not act)')}</span>
            )}
          </p>
        )}
      </div>

      {stats && (
        <p className="hint">
          {tp(stats.total, '{n} answer', '{n} answers')} ·{' '}
          {t('average {seconds} s', { seconds: (stats.avgMs / 1000).toFixed(1) })} ·{' '}
          {accuracy === null
            ? t('not rated yet')
            : t('you agreed with {percent}% of {rated} rated', {
                percent: accuracy,
                rated: stats.rated,
              })}{' '}
          ·{' '}
          <button type="button" className="link" onClick={() => openDialog('system1')}>
            {t('See and rate its answers')}
          </button>
        </p>
      )}
      <p className="hint">
        {t(
          'Purpose-built decision models (Laya, Kev) are coming; they will start in watch-only mode until your ratings show they are right.',
        )}
      </p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
