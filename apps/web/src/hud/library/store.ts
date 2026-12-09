import type { InstallPlan } from '@offivelle/protocol';
import { createStore } from 'zustand/vanilla';
import { openDialog } from '../../state/worldStore.ts';
import { libraryApi } from './api.ts';
import type { CatalogEntry } from './model.ts';

/** Where the "before you install" sheet came from: it decides the defaults and the buttons. */
export type SheetSource =
  | { from: 'catalog' | 'link'; plan: InstallPlan }
  /** An agent asked (request_install): the plan waits in the daemon; the owner approves or declines. */
  | { from: 'approval'; planId: string; approvalId: string; requestedBy: string; reason?: string };

export type LibraryView =
  | { at: 'browse' }
  | { at: 'installed' }
  | { at: 'sheet'; source: SheetSource }
  | { at: 'item'; id: string };

interface LibraryState {
  view: LibraryView;
  catalog: CatalogEntry[] | null;
  catalogError: string | null;
  /** Why this computer cannot run what needs the safety box (null where it can). */
  noBox: string | null;
  /** A note at the top of the list (installed, removed and what was kept…). */
  notice: { text: string; kept?: string[] } | null;
  /** Words to look for while browsing. */
  query: string;
}

export const libraryStore = createStore<LibraryState>(() => ({
  view: { at: 'browse' },
  catalog: null,
  catalogError: null,
  noBox: null,
  notice: null,
  query: '',
}));

export function showLibrary(view: LibraryView, notice: LibraryState['notice'] = null): void {
  libraryStore.setState({ view, notice });
}

/** Open the Library window (on a view, e.g. the sheet for an agent's request). */
export function openLibrary(view: LibraryView = { at: 'browse' }): void {
  showLibrary(view);
  openDialog('library');
}

let loading: Promise<void> | null = null;

/** Load (or reload) what the Library offers. */
export function loadCatalog(): Promise<void> {
  loading ??= libraryApi
    .catalog()
    .then((r) => libraryStore.setState({ catalog: r.catalog, noBox: r.noBox ?? null, catalogError: null }))
    .catch((e: Error) => libraryStore.setState({ catalogError: e.message }))
    .finally(() => {
      loading = null;
    });
  return loading;
}
