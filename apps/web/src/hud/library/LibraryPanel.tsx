import { useEffect } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { closeDialog, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { Modal } from '../Modal.tsx';
import { Browse } from './Browse.tsx';
import { InstalledList, ItemView } from './Installed.tsx';
import { Notice } from './parts.tsx';
import { Sheet } from './Sheet.tsx';
import { libraryStore, loadCatalog, showLibrary } from './store.ts';
import './library.css';

/**
 * The Library: browse company templates, art packs, tools, skills, programs and apps (or check a
 * link), read the "before you install" sheet, choose settings, and look after what's installed.
 */
export function LibraryPanel() {
  const view = useStore(libraryStore, (s) => s.view);
  const count = useStore(worldStore, (s) => Object.keys(s.world.installed).length);
  const query = useStore(libraryStore, (s) => s.query);
  // Fresh each time it opens (what's installed comes live with the world).
  useEffect(() => {
    void loadCatalog();
  }, []);
  const close = () => {
    closeDialog();
    showLibrary({ at: 'browse' });
    libraryStore.setState({ query: '' });
  };
  const tabs = view.at === 'browse' || view.at === 'installed';
  return (
    <Modal help="library" title={t('Library')} icon="library" onClose={close} className="library-modal">
      {tabs ? (
        <div className="lib-main">
          <div className="lib-top">
            <fieldset className="seg lib-tabs" aria-label={t('Library')}>
              <button
                type="button"
                aria-pressed={view.at === 'browse'}
                onClick={() => showLibrary({ at: 'browse' })}
              >
                {t('Browse')}
              </button>
              <button
                type="button"
                aria-pressed={view.at === 'installed'}
                onClick={() => showLibrary({ at: 'installed' })}
              >
                {t('Installed')}
                {count > 0 && <span className="lib-n">{count}</span>}
              </button>
            </fieldset>
            {view.at === 'browse' && (
              <label className="lib-search">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  value={query}
                  placeholder={t('Search the Library')}
                  aria-label={t('Search the Library')}
                  onChange={(e) => libraryStore.setState({ query: e.target.value })}
                />
              </label>
            )}
          </div>
          <div className="lib-scroll">
            <Notice />
            {view.at === 'browse' ? <Browse /> : <InstalledList />}
          </div>
        </div>
      ) : view.at === 'sheet' ? (
        <Sheet source={view.source} />
      ) : (
        <ItemView id={view.id} />
      )}
    </Modal>
  );
}
