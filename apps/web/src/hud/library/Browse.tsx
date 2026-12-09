import type { LibraryKind } from '@offivelle/protocol';
import { type FormEvent, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { libraryApi } from './api.ts';
import {
  type CatalogEntry,
  categoriesOf,
  entryStatus,
  type Filter,
  filterCatalog,
  KINDS,
  kindInfo,
  readLink,
} from './model.ts';
import { KindTile, LicenseTag, TrustBadge } from './parts.tsx';
import { libraryStore, loadCatalog, showLibrary } from './store.ts';

/** Browse what the Library offers by kind and category, search it, or check a link. */
export function Browse() {
  const catalog = useStore(libraryStore, (s) => s.catalog);
  const catalogError = useStore(libraryStore, (s) => s.catalogError);
  const query = useStore(libraryStore, (s) => s.query);
  const noBox = useStore(libraryStore, (s) => s.noBox);
  const [shown, setFilter] = useState<Omit<Filter, 'query'>>({ kind: 'all', category: null });
  const filter: Filter = { ...shown, query };
  const list = useMemo(() => filterCatalog(catalog ?? [], { ...shown, query }), [catalog, shown, query]);
  const categories = useMemo(() => categoriesOf(catalog ?? [], filter.kind), [catalog, filter.kind]);
  const count = (kind: LibraryKind) => (catalog ?? []).filter((e) => e.manifest.kind === kind).length;

  return (
    <div className="lib-browse">
      {noBox && (
        <p className="lib-no-box" role="note">
          <Icon name="info" size={15} /> {t(noBox)}{' '}
          {t(
            'What needs it stays off here: tools and programs that run directly on this computer. Everything else in the Library works as usual.',
          )}
        </p>
      )}
      <LinkCheck />
      <div className="lib-filters">
        <div className="lib-kinds" role="tablist" aria-label={t('Kinds')}>
          <button
            type="button"
            role="tab"
            aria-selected={filter.kind === 'all'}
            className={`lib-kind${filter.kind === 'all' ? ' on' : ''}`}
            onClick={() => setFilter({ kind: 'all', category: null })}
          >
            {t('All')} <span className="lib-n">{catalog?.length ?? ''}</span>
          </button>
          {KINDS.map((k) => (
            <button
              type="button"
              role="tab"
              key={k.id}
              aria-selected={filter.kind === k.id}
              className={`lib-kind${filter.kind === k.id ? ' on' : ''}`}
              onClick={() => setFilter({ kind: k.id, category: null })}
            >
              {t(k.label)} <span className="lib-n">{catalog ? count(k.id) || '' : ''}</span>
            </button>
          ))}
        </div>
      </div>
      {categories.length > 1 && (
        <fieldset className="lib-cats" aria-label={t('Categories')}>
          {categories.map((c) => (
            <button
              type="button"
              key={c}
              className={`lib-pick${filter.category === c ? ' on' : ''}`}
              aria-pressed={filter.category === c}
              onClick={() => setFilter({ ...shown, category: shown.category === c ? null : c })}
            >
              {c}
            </button>
          ))}
        </fieldset>
      )}

      {catalogError ? (
        <div className="lib-empty">
          <p className="error">{catalogError}</p>
          <button type="button" className="btn" onClick={() => void loadCatalog()}>
            {t('Try again')}
          </button>
        </div>
      ) : !catalog ? (
        <p className="hint lib-loading">{t('Loading the Library…')}</p>
      ) : list.length > 0 ? (
        <ul className="lib-grid">
          {list.map((e) => (
            <Card key={e.manifest.id} entry={e} />
          ))}
        </ul>
      ) : filter.query.trim() ? (
        <div className="lib-empty">
          <Icon name="search" size={22} />
          <p>{t('Nothing matches “{query}”.', { query: filter.query.trim() })}</p>
        </div>
      ) : filter.kind !== 'all' ? (
        <ComingSoon kind={filter.kind} />
      ) : (
        <div className="lib-empty">
          <p>{t('The Library is empty.')}</p>
        </div>
      )}
    </div>
  );
}

function ComingSoon({ kind }: { kind: LibraryKind }) {
  const k = kindInfo(kind);
  return (
    <div className="lib-empty">
      <KindTile kind={kind} size={44} />
      <strong>{t('{kind}: coming soon', { kind: t(k.label) })}</strong>
      <p>{t(k.blurb)}</p>
      <p className="hint">{t('The first picks arrive in a coming version of Offivelle Bots.')}</p>
    </div>
  );
}

function Card({ entry }: { entry: CatalogEntry }) {
  const m = entry.manifest;
  const item = useStore(worldStore, (s) => s.world.installed[m.id]);
  const status = entryStatus(m, item);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    if (status === 'installed' || status === 'installing' || status === 'error') {
      showLibrary({ at: 'item', id: m.id });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const plan = await libraryApi.inspect({ catalogId: m.id });
      showLibrary({ at: 'sheet', source: { from: 'catalog', plan } });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <li>
      <button type="button" className="lib-card" onClick={() => void open()} disabled={busy} aria-busy={busy}>
        <span className="lib-card-head">
          <KindTile kind={m.kind} />
          <span className="lib-card-title">
            <strong>{m.name}</strong>
            <span className="muted">
              {t(kindInfo(m.kind).one)}
              {m.category ? ` · ${m.category}` : ''}
            </span>
          </span>
        </span>
        <span className="lib-sum">{m.summary}</span>
        <span className="lib-card-meta">
          <span className="lib-pub">{m.publisher.name}</span>
          <TrustBadge trust={entry.trust} />
          <LicenseTag spdx={m.license} />
        </span>
        <span className={`lib-card-foot s-${status}`}>
          {error ? (
            <span className="lib-card-error">{error}</span>
          ) : busy ? (
            t('Checking…')
          ) : status === 'new' ? (
            <>
              {t('Look closer')} <Icon name="next" size={13} />
            </>
          ) : status === 'update' ? (
            <>
              <Icon name="download" size={13} /> {t('Update to {version}', { version: m.version })}
            </>
          ) : status === 'installing' ? (
            t('Installing…')
          ) : status === 'error' ? (
            <>
              <Icon name="error" size={13} /> {t('Installed, with a problem')}
            </>
          ) : (
            <>
              <Icon name="check" size={13} /> {t('Installed · {version}', { version: item?.version ?? '' })}
            </>
          )}
        </span>
      </button>
    </li>
  );
}

/** Paste a GitHub link: Offivelle Bots pins it to its current version and checks it. */
function LinkCheck() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async (e: FormEvent) => {
    e.preventDefault();
    const link = readLink(text);
    if ('error' in link) {
      setError(link.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const plan = await libraryApi.inspect(link);
      showLibrary({ at: 'sheet', source: { from: 'link', plan } });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const openTeam = async (file: File) => {
    if (file.size > 4 * 1024 * 1024) {
      setError(t('This team file is larger than 4 MB.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const plan = await libraryApi.inspect({ team: { name: file.name, text: await file.text() } });
      showLibrary({ at: 'sheet', source: { from: 'link', plan } });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="lib-link" onSubmit={(e) => void check(e)}>
      <label className="lib-link-field">
        <Icon name="link" size={15} />
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          placeholder={t('Paste a GitHub link to check it')}
          aria-label={t('A GitHub link')}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <button type="submit" className="btn" disabled={busy || !text.trim()}>
        {busy ? t('Checking…') : t('Check')}
      </button>
      {/* A whole team in one file: from OpenMausBot, BotMRR, or exported from here. */}
      <label className="btn lib-team-file" aria-disabled={busy}>
        <Icon name="team" size={15} /> {t('Open a team file')}
        <input
          type="file"
          accept=".json,.md,application/json,text/markdown"
          hidden
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void openTeam(file);
          }}
        />
      </label>
      {error ? (
        <p className="error lib-link-note">{error}</p>
      ) : (
        <p className="hint lib-link-note">
          {t('Offivelle Bots checks it first and shows you everything. Nothing installs without your OK.')}
        </p>
      )}
    </form>
  );
}
