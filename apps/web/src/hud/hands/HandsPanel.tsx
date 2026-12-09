import type { Hand, HandFamily, HandRisk, HandStatus } from '@offivelle/protocol';
import { useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp, tx } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { closeDialog, openDialog, worldStore } from '../../state/worldStore.ts';
import { Icon, type IconName } from '../../ui/icons.tsx';
import { Modal } from '../Modal.tsx';
import { ReflexSettings } from './ReflexSettings.tsx';
import './hands.css';

/**
 * Hands — what the team can do. Each hand works through something the owner already has (the
 * AI brain, a connected app, a free model on this computer, a Hugging Face account) and shows
 * the one step that would add it when it is missing.
 */

const FAMILIES: Array<[HandFamily, string]> = [
  ['web', tx('On the web')],
  ['see', tx('Seeing and reading')],
  ['work', tx('Doing the work')],
  ['mind', tx('Thinking and memory')],
  ['voice', tx('Voice')],
  ['make', tx('Making things')],
  ['people', tx('People')],
  ['money', tx('Money')],
];
const RISK: Record<HandRisk, string> = {
  read: tx('Only looks'),
  write: tx('Changes things'),
  contact: tx('Talks to people — asks you first'),
  spend: tx('Money — always asks you'),
};
const STATE: Record<HandStatus['state'], string> = {
  ready: tx('Ready'),
  setup: tx('One step'),
  'too-big': tx('Not on this computer'),
  soon: tx('Coming'),
};

/** Where a hand's one step goes; returns true when handled (the first-run setup keeps its own steps). */
export type HandRoute = (kind: NonNullable<HandStatus['action']>['kind']) => boolean;

function HandCard({
  hand,
  status,
  open,
  onOpen,
  refresh,
  route,
}: {
  hand: Hand;
  status: HandStatus;
  open: boolean;
  onOpen: () => void;
  refresh: () => void;
  route?: HandRoute;
}) {
  const [busy, setBusy] = useState(false);
  const act = () => {
    const a = status.action;
    if (!a) return;
    if (route?.(a.kind)) return;
    if (a.kind === 'apps') openDialog('apps');
    else if (a.kind === 'brains') openDialog('brains');
    else if (a.kind === 'huggingface') openDialog('props');
    else if (a.kind === 'reflex') onOpen();
    else if (a.kind === 'pull' && a.model) {
      setBusy(true);
      void api
        .pullModel(a.model)
        .then(() => setTimeout(refresh, 1500))
        .finally(() => setBusy(false));
    }
  };
  return (
    <li className={`hand ${status.state}${open ? ' open' : ''}`}>
      <div className="hand-top">
        <span className="hand-icon">
          <Icon name={hand.icon as IconName} size={18} />
        </span>
        <span className={`hand-state ${status.state}`}>{t(STATE[status.state])}</span>
      </div>
      <strong>{t(hand.name)}</strong>
      <span className="hand-verb">{t(hand.verb)}</span>
      <span className={`hand-risk ${hand.risk}`}>
        <span className="dot" aria-hidden="true" />
        {t(RISK[hand.risk])}
      </span>
      <span className="hint">
        {status.provider && status.state === 'ready' ? `${status.provider} · ` : ''}
        {status.detail}
      </span>
      <span className="hand-actions">
        {status.action && (
          <button type="button" className="btn small" disabled={busy} onClick={act}>
            {busy
              ? t('Starting…')
              : open && status.action.kind === 'reflex'
                ? t('Close')
                : status.action.label}
          </button>
        )}
        {hand.id === 'reflex' && status.action?.kind !== 'reflex' && (
          <button type="button" className="btn small ghost" onClick={onOpen}>
            {open ? t('Close') : t('Settings')}
          </button>
        )}
      </span>
    </li>
  );
}

export function HandsPanel() {
  return (
    <Modal help="abilities" title={t('Hands')} icon="hands" onClose={closeDialog} wide>
      <HandsBody />
    </Modal>
  );
}

/** What the team can do, by family — in Hands, and in the first-run setup (`route` keeps its steps there). */
export function HandsBody({ route }: { route?: HandRoute }) {
  const seq = useStore(worldStore, (s) => s.world.seq);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.hands>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reflex, setReflex] = useState(false);
  const load = useCallback(
    () =>
      api
        .hands()
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void seq;
    void load();
  }, [seq, load]);
  const statusOf = (id: string) => data?.status.find((s) => s.id === id);
  const count = (state: HandStatus['state']) => data?.status.filter((s) => s.state === state).length ?? 0;
  return (
    <div className="hands">
      <p className="lead">
        {t(
          'What your team can do. Each hand works through something you already have — your AI brain, an app you connected, or a free model on this computer. Risky hands always ask you first.',
        )}
      </p>
      {data && (
        <p className="hands-summary">
          <span className="hand-state ready">{tp(count('ready'), '{n} ready', '{n} ready')}</span>
          <span className="hand-state setup">
            {tp(count('setup'), '{n} one step away', '{n} one step away')}
          </span>
          {count('too-big') > 0 && (
            <span className="hand-state too-big">
              {tp(count('too-big'), '{n} not on this computer', '{n} not on this computer')}
            </span>
          )}
          <span className="hand-state soon">{tp(count('soon'), '{n} coming', '{n} coming')}</span>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="hint">{t('Checking what your team can do…')}</p>}
      {data &&
        FAMILIES.map(([family, title]) => {
          const hands = data.hands.filter((h) => h.family === family);
          if (hands.length === 0) return null;
          return (
            <section key={family} className="hand-family">
              <h4>{t(title)}</h4>
              <ul className="hand-grid">
                {hands.map((hand) => {
                  const status = statusOf(hand.id);
                  return status ? (
                    <HandCard
                      key={hand.id}
                      hand={hand}
                      status={status}
                      open={hand.id === 'reflex' && reflex}
                      onOpen={() => setReflex((r) => !r)}
                      refresh={() => void load()}
                      {...(route ? { route } : {})}
                    />
                  ) : null;
                })}
              </ul>
              {family === 'mind' && reflex && (
                <div className="hand-detail">
                  <h4>
                    <Icon name="system1" size={16} /> {t('Reflex — tuning')}
                  </h4>
                  <ReflexSettings />
                </div>
              )}
            </section>
          );
        })}
    </div>
  );
}
