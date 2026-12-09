import type { InstalledItem } from '@offivelle/protocol';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Icon } from '../../ui/icons.tsx';
import { type AppState, appsApi, openApp } from './apps-api.ts';
import { ContainerToolCard } from './ContainerToolCard.tsx';
import { showLibrary } from './store.ts';

/** An app's state, looked at again now and then (it stops by itself when nobody uses it). */
function useAppState(item: InstalledItem) {
  const [state, setState] = useState<AppState | null>(null);
  const load = useCallback(() => {
    appsApi
      .state(item.id)
      .then(setState)
      .catch(() => setState(null));
  }, [item.id]);
  useEffect(() => {
    void item.updatedAt;
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load, item.updatedAt]);
  return { state, load };
}

/** The Open button alone (for a row in the installed list). */
export function OpenAppButton({ item, small = false }: { item: InstalledItem; small?: boolean }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setOpening(true);
    setError(null);
    try {
      await openApp(item.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpening(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className={`btn ${small ? 'small ' : ''}primary`}
        disabled={opening || item.status !== 'ready'}
        onClick={() => void open()}
        title={t('Opens in its own window')}
      >
        <Icon name="external" size={small ? 12 : 14} /> {opening ? t('Opening…') : t('Open')}
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
}

/**
 * An installed app's page: open it, whether it runs right now, the key agents use with it, and
 * where its data is kept (with "remove it with its data").
 */
export function AppControls({ item }: { item: InstalledItem }) {
  const { state, load } = useAppState(item);
  const stop = async () => {
    await appsApi.stop(item.id).catch(() => undefined);
    load();
  };
  return (
    <section className="lib-group lib-app">
      <h3 className="lib-section-title">{t('Its window')}</h3>
      <div className="lib-meta">
        <OpenAppButton item={item} />
        {state && (
          <span className="lib-health muted">
            {state.running ? t('Running on this Mac') : t('Stopped — it starts when you open it')}
          </span>
        )}
        {state?.running && (
          <button type="button" className="btn small ghost" onClick={() => void stop()}>
            <Icon name="stop" size={12} /> {t('Stop now')}
          </button>
        )}
      </div>
      <p className="lib-hint">
        {t(
          'Only on this Mac: other websites can’t reach it, and it stops when nobody has used it for a while.',
        )}
      </p>
      {state?.runs === 'container' && <ContainerToolCard />}
      {state && state.agents !== 'none' && <AgentKey item={item} state={state} onSaved={load} />}
      {state && (
        <p className="lib-hint">
          <Icon name="vault" size={12} /> {t('Its data is kept in {folder}.', { folder: state.data })}{' '}
          <button type="button" className="link danger" onClick={() => void removeWithData(item)}>
            {t('Remove it with its data')}
          </button>
        </p>
      )}
    </section>
  );
}

/** Agents use the app through its own tools, with a key the owner makes in the app for them. */
function AgentKey({ item, state, onSaved }: { item: InstalledItem; state: AppState; onSaved: () => void }) {
  const [editing, setEditing] = useState(state.agents === 'needs-key');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const filled = state.keys.every((k) => values[k.key]?.trim());
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await appsApi.saveKeys(
        item.id,
        Object.fromEntries(state.keys.map((k) => [k.key, (values[k.key] ?? '').trim()])),
      );
      setValues({});
      setEditing(false);
      setDone(
        r.tools?.length
          ? t('Saved. Agents you allow can now use its {n} tools.', { n: r.tools.length })
          : t('Saved.'),
      );
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lib-agent-key">
      <h4 className="lib-section-title">{t('Agents')}</h4>
      {state.agents === 'ready' && !editing && state.keys.length === 0 && (
        <p className="lib-hint">
          <Icon name="done" size={12} /> {t('Agents use it through its own tools.')}
        </p>
      )}
      {state.agents === 'ready' && !editing && state.keys.length > 0 && (
        <p className="lib-hint">
          <Icon name="done" size={12} />{' '}
          {t('Agents use it through its own tools, with the limited key you made.')}{' '}
          <button type="button" className="link" onClick={() => setEditing(true)}>
            {t('Change the key')}
          </button>
        </p>
      )}
      {editing && (
        <>
          <p className="lib-hint">
            {t('Make a key for agents in the app (a limited account is best), then paste it here.')}
            {state.keyHelp ? ` ${state.keyHelp}` : ''}
          </p>
          {state.keys.map((k) => (
            <label key={k.key} className="lib-row lib-stack">
              <span className="lib-label">
                <span>{k.label}</span>
                {k.help && <small>{k.help}</small>}
              </span>
              <input
                className="lib-input"
                type="password"
                autoComplete="off"
                value={values[k.key] ?? ''}
                onChange={(e) => setValues({ ...values, [k.key]: e.target.value })}
              />
            </label>
          ))}
          <small className="lib-hint">
            <Icon name="lock" size={12} />{' '}
            {t(
              'Kept in Offivelle Bots’ key store on this computer. Agents never see it, and it’s never shown again.',
            )}
          </small>
          <div className="lib-meta">
            <button
              type="button"
              className="btn small primary"
              disabled={!filled || busy}
              onClick={() => void save()}
            >
              {busy ? t('Checking…') : t('Save the key')}
            </button>
            {state.agents === 'ready' && (
              <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
                {t('Cancel')}
              </button>
            )}
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {done && <p className="lib-hint">{done}</p>}
    </div>
  );
}

async function removeWithData(item: InstalledItem): Promise<void> {
  if (
    !window.confirm(
      t('Remove {name} and delete its data? This can’t be undone — its backups go too.', { name: item.name }),
    )
  )
    return;
  try {
    const { kept } = await appsApi.removeWithData(item.id);
    showLibrary({ at: 'installed' }, { text: t('Removed {name} and its data.', { name: item.name }), kept });
  } catch (e) {
    window.alert((e as Error).message);
  }
}
