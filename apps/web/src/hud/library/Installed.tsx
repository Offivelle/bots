import type { InstalledItem } from '@offivelle/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { AppControls, OpenAppButton } from './AppControls.tsx';
import { libraryApi, type ToolReview } from './api.ts';
import {
  compareVersions,
  type Draft,
  describeMade,
  draftForItem,
  itemActions,
  itemOptions,
  kindInfo,
  type LiveTool,
  missingOptions,
  settingsPatch,
  usesRules,
} from './model.ts';
import { KindTile, LicenseTag, StatusTag, TrustBadge } from './parts.tsx';
import { SettingsForm } from './SettingsForm.tsx';
import { libraryStore, showLibrary } from './store.ts';

const day = (ts: number) =>
  new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });

/** The catalog's entry for an installed item, and its version when that is newer. */
function useCatalogEntry(id: string) {
  const catalog = useStore(libraryStore, (s) => s.catalog);
  return catalog?.find((e) => e.manifest.id === id);
}

/** Check whether it still works (the kind's own check, or its status). */
function useHealth(id: string) {
  const [health, setHealth] = useState<{ ok: boolean; detail?: string } | 'checking' | null>(null);
  const check = () => {
    setHealth('checking');
    libraryApi
      .health(id)
      .then(setHealth)
      .catch((e: Error) => setHealth({ ok: false, detail: e.message }));
  };
  return { health, check };
}

function HealthNote({ health }: { health: ReturnType<typeof useHealth>['health'] }) {
  if (!health) return null;
  if (health === 'checking') return <span className="lib-health muted">{t('Checking…')}</span>;
  return (
    <span className={`lib-health ${health.ok ? 'ok' : 'bad'}`}>
      <Icon name={health.ok ? 'done' : 'error'} size={13} /> {health.ok ? t('Works') : t('Not working')}
      {health.detail ? ` — ${health.detail}` : ''}
    </span>
  );
}

/** Remove it, then show what was kept on purpose (people a template hired, placed objects…). */
async function remove(item: InstalledItem): Promise<void> {
  if (
    !window.confirm(
      t(
        'Remove {name}? Its files are deleted. Offivelle Bots tells you what it keeps on purpose, like people a template hired.',
        { name: item.name },
      ),
    )
  )
    return;
  try {
    const { kept } = await libraryApi.uninstall(item.id);
    showLibrary({ at: 'installed' }, { text: t('Removed {name}.', { name: item.name }), kept });
  } catch (e) {
    window.alert((e as Error).message);
  }
}

/** Ask for the newest version: the check runs again and the sheet shows what changed. */
async function update(id: string, setError: (e: string | null) => void): Promise<void> {
  setError(null);
  try {
    const plan = await libraryApi.inspect({ catalogId: id });
    showLibrary({ at: 'sheet', source: { from: 'catalog', plan } });
  } catch (e) {
    setError((e as Error).message);
  }
}

export function InstalledList() {
  const installed = useStore(worldStore, (s) => s.world.installed);
  const items = useMemo(
    () => Object.values(installed).sort((a, b) => a.name.localeCompare(b.name)),
    [installed],
  );
  if (items.length === 0) {
    return (
      <div className="lib-empty">
        <Icon name="library" size={24} />
        <p>{t('Nothing installed yet.')}</p>
        <p className="hint">
          {t('Browse the Library for a ready-made team, art for your office, or tools.')}
        </p>
        <button type="button" className="btn" onClick={() => showLibrary({ at: 'browse' })}>
          {t('Browse the Library')}
        </button>
      </div>
    );
  }
  return (
    <ul className="lib-installed">
      {items.map((i) => (
        <Row key={i.id} item={i} />
      ))}
    </ul>
  );
}

function Row({ item }: { item: InstalledItem }) {
  const entry = useCatalogEntry(item.id);
  const newer =
    entry && compareVersions(entry.manifest.version, item.version) > 0 ? entry.manifest.version : null;
  const { health, check } = useHealth(item.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className={`lib-irow ${item.status}`}>
      <button
        type="button"
        className="lib-irow-main"
        onClick={() => showLibrary({ at: 'item', id: item.id })}
      >
        <KindTile kind={item.kind} />
        <span className="lib-irow-text">
          <strong>
            {item.name} <span className="lib-ver">{item.version}</span>
          </strong>
          <span className="muted">
            {t(kindInfo(item.kind).one)} · {item.publisher}
          </span>
        </span>
      </button>
      <StatusTag status={item.status} />
      <div className="lib-irow-actions">
        {newer && (
          <button
            type="button"
            className="btn small primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void update(item.id, setError).finally(() => setBusy(false));
            }}
          >
            {busy ? t('Checking…') : t('Update to {version}', { version: newer })}
          </button>
        )}
        {item.kind === 'app' && <OpenAppButton item={item} small />}
        <button type="button" className="btn small" onClick={() => showLibrary({ at: 'item', id: item.id })}>
          {t('Settings')}
        </button>
        <button
          type="button"
          className="btn small ghost"
          onClick={check}
          title={t('Check that it still works')}
        >
          <Icon name="health" size={13} /> {t('Check')}
        </button>
        <button type="button" className="btn small ghost danger" onClick={() => void remove(item)}>
          {t('Remove')}
        </button>
      </div>
      {(item.error || error || health) && (
        <div className="lib-irow-notes">
          {item.error && <span className="error">{item.error}</span>}
          {error && <span className="error">{error}</span>}
          <HealthNote health={health} />
        </div>
      )}
    </li>
  );
}

/** One installed item: what it is, what it added, and the owner's settings for it. */
/** Tools for agents: the actions as the running server describes them, and changes to review. */
function useLiveTools(item: InstalledItem) {
  const [live, setLive] = useState<LiveTool[] | undefined>(undefined);
  const [review, setReview] = useState<ToolReview[]>([]);
  const load = useCallback(() => {
    if (item.kind !== 'mcp' && item.kind !== 'cli') return;
    libraryApi
      .tools(item.id)
      .then((r) => {
        setLive(r.tools);
        setReview(r.review);
      })
      .catch(() => undefined);
  }, [item.id, item.kind]);
  // Again when the item changes (a pause or an update arrives as a world change).
  useEffect(() => {
    void item.updatedAt;
    load();
  }, [load, item.updatedAt]);
  const accept = async () => {
    await libraryApi.acceptTools(item.id);
    load();
  };
  return { live, review, accept };
}

/** A tool changed what it says it does, or added actions: paused until the owner looks. */
function ReviewChanges({ review, onAccept }: { review: ToolReview[]; onAccept: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="lib-warnings lib-review">
      <h4>
        <Icon name="error" size={15} /> {t('Paused: it changed what it says it does')}
      </h4>
      <p className="hint">
        {t('Tools can be changed to trick agents. Read what changed; accepted new actions start off.')}
      </p>
      <ul>
        {review.map((r) => (
          <li key={`${r.change}-${r.after.name}`}>
            <strong>
              {r.after.title || r.after.name} · {r.change === 'new' ? t('new action') : t('changed')}
            </strong>
            {r.before && r.before.description !== r.after.description && (
              <span className="lib-was">
                {t('Before: {description}', { description: r.before.description || t('(no description)') })}
              </span>
            )}
            <span>
              {t('Now: {description}', { description: r.after.description || t('(no description)') })}
            </span>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
      <button
        type="button"
        className="btn small primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          onAccept()
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? t('Accepting…') : t('I read it — accept the changes')}
      </button>
    </section>
  );
}

export function ItemView({ id }: { id: string }) {
  const item = useStore(worldStore, (s) => s.world.installed[id]);
  if (!item) {
    return (
      <div className="lib-scroll">
        <button type="button" className="link lib-back" onClick={() => showLibrary({ at: 'installed' })}>
          <Icon name="back" size={14} /> {t('Installed')}
        </button>
        <p className="hint">{t('It isn’t installed any more.')}</p>
      </div>
    );
  }
  return <ItemSettings key={item.id} item={item} />;
}

function ItemSettings({ item }: { item: InstalledItem }) {
  const entry = useCatalogEntry(item.id);
  const agents = useStore(worldStore, (s) => s.world.agents);
  const departments = useStore(worldStore, (s) => s.world.departments);
  const [draft, setDraft] = useState<Draft>(() => draftForItem(item));
  const [saved, setSaved] = useState<string>(() => JSON.stringify(draftForItem(item)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const { health, check } = useHealth(item.id);
  const { live, review, accept } = useLiveTools(item);
  const manifest = entry?.manifest;
  const options = itemOptions(item, manifest);
  const actions = itemActions(item, manifest, live);
  const made = describeMade(item.made, { agents, departments });
  const newer = manifest && compareVersions(manifest.version, item.version) > 0 ? manifest.version : null;
  const changed = JSON.stringify(draft) !== saved;
  const missing = missingOptions(draft, options, false);
  const hasSettings = usesRules(item.kind) || options.length > 0;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await libraryApi.updateSettings(item.id, settingsPatch(draft, item.kind, options));
      const fresh = draftForItem(next);
      setDraft(fresh);
      setSaved(JSON.stringify(fresh));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lib-sheet">
      <div className="lib-scroll lib-sheet-body">
        <button type="button" className="link lib-back" onClick={() => showLibrary({ at: 'installed' })}>
          <Icon name="back" size={14} /> {t('Installed')}
        </button>
        <div className="lib-sheet-head">
          <KindTile kind={item.kind} size={46} />
          <div>
            <p className="lib-eyebrow">{t(kindInfo(item.kind).one)}</p>
            <h3>
              {item.name} <span className="lib-ver">{item.version}</span> <StatusTag status={item.status} />
            </h3>
            <p className="lib-summary">{item.summary}</p>
            <div className="lib-meta">
              <button type="button" className="btn small ghost" onClick={check}>
                <Icon name="health" size={13} /> {t('Check it works')}
              </button>
              <HealthNote health={health} />
              {newer && (
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => void update(item.id, setUpdateError)}
                >
                  {t('Update to {version}', { version: newer })}
                </button>
              )}
            </div>
            {updateError && <p className="error">{updateError}</p>}
          </div>
        </div>
        {item.error && <p className="error">{item.error}</p>}
        {review.length > 0 && <ReviewChanges review={review} onAccept={accept} />}

        <dl className="lib-facts">
          <div>
            <dt>{t('Who made it')}</dt>
            <dd>
              {item.publisher} <TrustBadge trust={item.trust} />
            </dd>
          </div>
          <div>
            <dt>{t('License')}</dt>
            <dd>
              <LicenseTag spdx={item.license} />
            </dd>
          </div>
          <div>
            <dt>{t('Installed on')}</dt>
            <dd>
              {day(item.installedAt)}
              {item.previous && (
                <small>
                  {t('Updated from {version} on {date}', {
                    version: item.previous.version,
                    date: day(item.previous.at),
                  })}
                </small>
              )}
            </dd>
          </div>
          {made.length > 0 && (
            <div>
              <dt>{t('What it added')}</dt>
              <dd>{made.join(' · ')}</dd>
            </div>
          )}
        </dl>

        {item.kind === 'app' && <AppControls item={item} />}

        {hasSettings && (
          <section className="lib-group lib-yours">
            <h3 className="lib-section-title">{t('Your settings')}</h3>
            <SettingsForm
              kind={item.kind}
              draft={draft}
              onChange={setDraft}
              actions={actions}
              options={options}
              wantsNetwork={!!manifest?.permissions.network}
              installing={false}
            />
          </section>
        )}
      </div>
      <footer className="lib-sheet-foot">
        {(error || missing.length > 0) && (
          <p className={error ? 'error' : 'hint'}>
            {error ?? t('Fill in: {fields}', { fields: missing.join(', ') })}
          </p>
        )}
        <button type="button" className="btn ghost danger" onClick={() => void remove(item)}>
          {t('Remove')}
        </button>
        <span className="lib-grow" />
        {hasSettings && (
          <>
            <button
              type="button"
              className="btn ghost"
              disabled={!changed || busy}
              onClick={() => setDraft(JSON.parse(saved) as Draft)}
            >
              {t('Undo')}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!changed || busy || missing.length > 0}
              onClick={() => void save()}
            >
              {busy ? t('Saving…') : changed ? t('Save') : t('Saved')}
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
