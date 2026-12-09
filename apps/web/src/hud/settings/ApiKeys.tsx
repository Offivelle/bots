import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { worldStore } from '../../state/worldStore.ts';
import { Group, Row, Switch } from './Settings.tsx';

type Provider = 'anthropic' | 'openai';
const BRAIN: Record<Provider, { brain: 'claude' | 'codex'; name: string; maker: string }> = {
  anthropic: { brain: 'claude', name: 'Claude', maker: 'Anthropic' },
  openai: { brain: 'codex', name: 'ChatGPT', maker: 'OpenAI' },
};

/**
 * Paying per use with an API key instead of a plan: the owner's own choice, per brain. A key goes
 * in once and is never shown again (only its last characters). With a key in use, the daily
 * limit is a hard limit in real money.
 */
export function ApiKeys() {
  const company = useStore(worldStore, (s) => s.world.company);
  const [keys, setKeys] = useState<Record<Provider, { set: boolean; hint?: string }> | null>(null);
  const [draft, setDraft] = useState<Record<Provider, string>>({ anthropic: '', openai: '' });
  const [limit, setLimit] = useState<string>(String(company.dailyBudgetUsd ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api
      .brainKeys()
      .then((r) => setKeys(r.keys))
      .catch((e: Error) => setError(e.message));
  }, []);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    void work()
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  if (!keys) return error ? <p className="setup-warn">{error}</p> : null;
  const paying = (['anthropic', 'openai'] as const).some((p) => company.billing?.[BRAIN[p].brain] === 'api');
  return (
    <>
      <h3 className="backup-title">{t('Pay per use with an API key (advanced)')}</h3>
      <p className="hint">
        {t(
          'Your plan is the default and costs nothing extra. A key is billed by its maker for every use, in real money. Use one only if you know you want that.',
        )}
      </p>
      {(['anthropic', 'openai'] as const).map((p) => {
        const { brain, name, maker } = BRAIN[p];
        const on = company.billing?.[brain] === 'api';
        return (
          <Group key={p} title={t('{name} with a key from {maker}', { name, maker })}>
            <Row
              label={t('Key')}
              hint={
                keys[p].set
                  ? t('Saved (ends in {hint}). It is never shown again.', { hint: keys[p].hint ?? '…' })
                  : t('None saved')
              }
            >
              <input
                type="password"
                autoComplete="off"
                value={draft[p]}
                aria-label={t('API key for {name}', { name })}
                placeholder={t('Paste the key')}
                onChange={(e) => setDraft({ ...draft, [p]: e.target.value })}
              />
              <button
                type="button"
                className="btn small"
                disabled={busy || draft[p].trim().length < 10}
                onClick={() =>
                  run(async () => {
                    setKeys((await api.setBrainKey(p, draft[p].trim())).keys);
                    setDraft({ ...draft, [p]: '' });
                  })
                }
              >
                {t('Save')}
              </button>
              {keys[p].set && (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api.removeBrainKey(p);
                      setKeys((await api.brainKeys()).keys);
                    })
                  }
                >
                  {t('Remove')}
                </button>
              )}
            </Row>
            <Row
              label={t('Use the key instead of my plan')}
              hint={on ? t('{name} is billed per use now', { name }) : t('{name} uses your plan', { name })}
            >
              <Switch
                label={t('Use the key for {name}', { name })}
                checked={on}
                disabled={busy || (!keys[p].set && !on)}
                onChange={(v) =>
                  run(() =>
                    api.updateCompany({ billing: { ...company.billing, [brain]: v ? 'api' : 'plan' } }),
                  )
                }
              />
            </Row>
          </Group>
        );
      })}
      <Group
        foot={
          paying
            ? t(
                'A key is in use: when today’s spending reaches this amount, your agents stop until tomorrow. Nothing is ever spent beyond it.',
              )
            : t('With a plan this is only a guide: it shows when a day was heavier than you wanted.')
        }
      >
        <Row label={t('Daily limit, in US dollars')} hint={t('0 or empty: no limit')}>
          <input
            type="number"
            min={0}
            max={10000}
            step={1}
            value={limit}
            aria-label={t('Daily limit in US dollars')}
            onChange={(e) => setLimit(e.target.value)}
          />
          <button
            type="button"
            className="btn small"
            disabled={busy || Number(limit || 0) === (company.dailyBudgetUsd ?? 0)}
            onClick={() => run(() => api.updateCompany({ dailyBudgetUsd: Math.max(0, Number(limit) || 0) }))}
          >
            {t('Save')}
          </button>
        </Row>
      </Group>
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
