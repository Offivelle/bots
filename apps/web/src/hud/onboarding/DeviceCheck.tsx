import type { DeviceReport, ModelAdvice } from '@offivelle/protocol';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { t, tp, tx } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { Icon, type IconName } from '../../ui/icons.tsx';
import './device.css';

/**
 * The device check: the first thing a new owner sees. It looks at this computer (chip, memory,
 * graphics, storage, internet) and says which free local AI models run well on it. The model
 * list is a signed catalog that updates itself; nothing about the computer leaves it.
 */

let shared: Promise<DeviceReport> | null = null;
/** One device report for the whole page (the check takes about a second). */
export function useDevice(withInternet = false) {
  const [report, setReport] = useState<DeviceReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const measure = useCallback(() => {
    setMeasuring(true);
    api
      .deviceInternet()
      .then((r) => {
        setReport(r);
        shared = Promise.resolve(r);
      })
      .catch((e: Error) => setError(t('Internet: {error}', { error: e.message })))
      .finally(() => setMeasuring(false));
  }, []);
  const recheck = useCallback(() => {
    shared = api.device(true);
    shared.then(setReport).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    shared ??= api.device();
    let alive = true;
    shared
      .then((r) => {
        if (!alive) return;
        setReport(r);
        if (withInternet && !r.internet) measure();
      })
      .catch((e: Error) => {
        shared = null;
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [withInternet, measure]);
  return { report, error, measuring, measure, recheck };
}

/** The local model this computer should download (or undefined when local AI wouldn't run well). */
export function bestLocal(report: DeviceReport | null): ModelAdvice | undefined {
  return report?.advice.find((a) => a.label === 'best') ?? report?.advice.find((a) => a.label === 'small');
}

const LABEL: Record<NonNullable<ModelAdvice['label']>, string> = {
  best: tx('Best for you'),
  fast: tx('Fastest'),
  smarter: tx('Smarter, slower'),
  small: tx('Will be basic'),
};
const FIT: Record<ModelAdvice['fit'], string> = {
  fits: tx('Fits'),
  tight: tx('Just fits'),
  slow: tx('Slow here'),
  'too-big': tx('Too big'),
};

const VERDICT: Record<DeviceReport['verdict'], { title: string; body: string }> = {
  great: {
    title: tx('Your computer can run free, private AI well.'),
    body: tx(
      'Your team can think right here — no subscription, nothing leaves this computer. ChatGPT or Claude still add web research and the strongest thinking.',
    ),
  },
  good: {
    title: tx('Your computer can run free AI.'),
    body: tx('Good for everyday tasks. For the strongest results and web research, use ChatGPT or Claude.'),
  },
  small: {
    title: tx('Free AI will be basic on this computer.'),
    body: tx('It works for simple tasks. ChatGPT or Claude will do far better work.'),
  },
  cloud: {
    title: tx('This computer is best with ChatGPT or Claude.'),
    body: tx('Local AI would be too slow here. Your team will think with the subscription you already have.'),
  },
};

function words(tps: number): string {
  return tps >= 60 ? t('very fast') : tps >= 25 ? t('fast') : tps >= 12 ? t('steady') : t('slow');
}

function Row({
  icon,
  label,
  value,
  detail,
}: {
  icon: IconName;
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <li className="device-row">
      <Icon name={icon} size={16} />
      <span className="device-label">{label}</span>
      <strong>{value}</strong>
      {detail && <span className="hint">{detail}</span>}
    </li>
  );
}

export function ModelCard({ a }: { a: ModelAdvice }) {
  return (
    <li className={`model-card${a.label === 'best' ? ' best' : ''}`}>
      <div className="model-head">
        {a.label ? <span className={`model-label ${a.label}`}>{t(LABEL[a.label])}</span> : null}
        {a.installed && <span className="ready-chip">{t('On this computer')}</span>}
      </div>
      <strong>{a.model.name}</strong>
      <span className="hint">
        {a.model.maker ? `${a.model.maker} · ` : ''}
        {a.model.license}
        {a.model.capabilities.includes('vision') ? ` · ${t('sees images')}` : ''}
      </span>
      <dl>
        <div>
          <dt>{t('Speed')}</dt>
          <dd>
            {words(a.tokensPerSec)} ·{' '}
            {a.measured
              ? t('~{n} words/s (measured)', { n: a.tokensPerSec })
              : t('~{n} words/s', { n: a.tokensPerSec })}
          </dd>
        </div>
        <div>
          <dt>{t('Memory')}</dt>
          <dd>{t('{size} GB', { size: a.needGb })}</dd>
        </div>
        <div>
          <dt>{t('Download')}</dt>
          <dd>
            {a.downloadMin
              ? t('{size} GB · ~{minutes} min', { size: a.model.sizeGb.toFixed(1), minutes: a.downloadMin })
              : t('{size} GB', { size: a.model.sizeGb.toFixed(1) })}
          </dd>
        </div>
      </dl>
      {a.model.note && <span className="hint">{a.model.note}</span>}
    </li>
  );
}

/**
 * The whole check: computer, verdict, the picks, and every other model with its fit. `apps`: the
 * local-AI apps found on this computer (first-run setup), shown under the verdict.
 */
export function DeviceCheck({ onContinue, apps }: { onContinue?: () => void; apps?: ReactNode }) {
  const { report, error, measuring, measure, recheck } = useDevice(true);
  const [all, setAll] = useState(false);
  if (!report)
    return (
      <div className="form device">
        {error ? <p className="error">{error}</p> : <p className="lead">{t('Looking at your computer…')}</p>}
        {!error && (
          <div className="bar busy" aria-hidden="true">
            <span />
          </div>
        )}
        {error && onContinue && (
          <footer>
            <button type="button" className="btn primary" onClick={onContinue}>
              {t('Continue')}
            </button>
          </footer>
        )}
      </div>
    );
  const hw = report.hardware;
  const picks = report.advice.filter((a) => a.label);
  const others = report.advice.filter((a) => !a.label);
  const verdict = VERDICT[report.verdict];
  const gpu =
    hw.gpu.budgetSource === 'cpu'
      ? t('Local AI runs on the processor here')
      : hw.bandwidthGBs
        ? t('{size} GB of memory for AI · {speed} GB/s', { size: hw.gpu.budgetGb, speed: hw.bandwidthGBs })
        : t('{size} GB of memory for AI', { size: hw.gpu.budgetGb });
  return (
    <div className="form device">
      <p className="lead">
        {t(
          'A quick look at your computer, so your team runs at its best. Nothing about it leaves this computer.',
        )}
      </p>
      <ul className="device-rows" aria-label={t('Your computer')}>
        <Row
          icon="brains"
          label={t('Chip')}
          value={hw.chip.replace(/\(R\)|\(TM\)/g, '')}
          detail={
            hw.translated
              ? tp(
                  hw.cores.total,
                  '{n} core · running through Rosetta',
                  '{n} cores · running through Rosetta',
                )
              : tp(hw.cores.total, '{n} core', '{n} cores')
          }
        />
        <Row
          icon="quota"
          label={t('Memory')}
          value={t('{size} GB', { size: hw.ramGb })}
          detail={t('{size} GB free now', { size: hw.freeRamGb })}
        />
        <Row
          icon="monitor"
          label={t('Graphics')}
          value={hw.gpu.cores ? t('{n}-core GPU', { n: hw.gpu.cores }) : hw.gpu.name}
          detail={gpu}
        />
        <Row icon="box" label={t('Storage')} value={t('{size} GB free', { size: hw.diskFreeGb })} />
        <Row
          icon="web"
          label={t('Internet')}
          value={
            report.internet
              ? t('{speed} Mbit/s', { speed: report.internet.mbps })
              : measuring
                ? t('Measuring…')
                : '—'
          }
          detail={report.internet ? undefined : measuring ? undefined : t('not measured')}
        />
      </ul>
      <div className={`device-verdict ${report.verdict}`}>
        <strong>{t(verdict.title)}</strong>
        <span>{t(verdict.body)}</span>
      </div>
      {apps}
      {picks.length > 0 && (
        <>
          <h4 className="device-sub">{t('Free AI models for your computer')}</h4>
          <ul className="model-cards">
            {picks.map((a) => (
              <ModelCard key={a.model.id} a={a} />
            ))}
          </ul>
        </>
      )}
      <details
        className="device-all"
        open={all}
        onToggle={(e) => setAll((e.target as HTMLDetailsElement).open)}
      >
        <summary>
          {report.catalog.source === 'online'
            ? tp(
                report.advice.length,
                'All {n} model · list from {date} (updated online)',
                'All {n} models · list from {date} (updated online)',
                { date: report.catalog.generated },
              )
            : tp(
                report.advice.length,
                'All {n} model · list from {date}',
                'All {n} models · list from {date}',
                {
                  date: report.catalog.generated,
                },
              )}
        </summary>
        <ul className="model-list">
          {others.map((a) => (
            <li key={a.model.id}>
              <span>{a.model.name}</span>
              <span className={`fit ${a.fit}`}>
                {a.fit === 'too-big'
                  ? t('Too big — needs {size} GB', { size: Math.ceil(a.needGb / 0.74) })
                  : t(FIT[a.fit])}
              </span>
              <span className="hint">
                {a.fit === 'too-big' ? '' : `${t('~{n} words/s', { n: a.tokensPerSec })} · `}
                {t('{size} GB', { size: a.model.sizeGb.toFixed(1) })}
                {a.model.reviewed ? '' : ` · ${t('new')}`}
              </span>
            </li>
          ))}
        </ul>
      </details>
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" onClick={recheck}>
          <Icon name="retry" size={14} /> {t('Check again')}
        </button>
        {!report.internet && !measuring && (
          <button type="button" className="btn ghost" onClick={measure}>
            <Icon name="web" size={14} /> {t('Measure internet')}
          </button>
        )}
        {onContinue && (
          <button type="button" className="btn primary" onClick={onContinue}>
            {t('Continue')}
          </button>
        )}
      </footer>
    </div>
  );
}
