import type { OpenedApp } from '@offivelle/protocol';
import { t } from '../../i18n/index.ts';
import { refused, unreachable } from '../../net/errors.ts';
import { LibraryError } from './api.ts';

/**
 * Apps with a window (daemon: apps/daemon/src/library/app.ts and app-routes.ts): open one, what
 * it is doing, the key agents use with it, and Apple's container tool for the bigger apps.
 */

/** GET /v1/library/:id/app */
export interface AppState {
  runs: 'native' | 'container';
  running: boolean;
  /** Agents: it has no tools for them, it waits for the owner's key, or they can use it. */
  agents: 'none' | 'needs-key' | 'ready';
  keys: Array<{ key: string; label: string; help?: string }>;
  /** How to make the key, in the app's own words (from its manifest). */
  keyHelp?: string;
  /** Where its data is kept on this computer. */
  data: string;
}

/** GET /v1/library/container-tool */
export interface ContainerToolStatus {
  state:
    | 'unsupported'
    | 'missing'
    | 'downloading'
    | 'checking'
    | 'waiting-for-password'
    | 'starting'
    | 'ready'
    | 'error';
  detail: string;
  version?: string;
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch (err) {
    throw new LibraryError(0, unreachable(err).message);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok)
    throw new LibraryError(res.status, refused(res.status, { error: json.error ?? json.message }).message);
  return json as T;
}

const at = (id: string) => `/v1/library/${encodeURIComponent(id)}`;

export const appsApi = {
  /** Start it and get its address (owner only). */
  open: (id: string) => call<OpenedApp>('POST', `${at(id)}/open`, {}),
  state: (id: string) => call<AppState>('GET', `${at(id)}/app`),
  /** The key the owner made in the app for agents (kept in the key store; agents never see it). */
  saveKeys: (id: string, secrets: Record<string, string>) =>
    call<{ saved: string[]; tools?: Array<{ name: string }> }>('POST', `${at(id)}/keys`, { secrets }),
  stop: (id: string) => call<{ stopped: boolean }>('POST', `${at(id)}/stop`, {}),
  /** Remove it and delete its data too (the plain Remove keeps the data). */
  removeWithData: (id: string) => call<{ kept: string[] }>('DELETE', `${at(id)}?data=delete`),
  containerTool: () => call<ContainerToolStatus>('GET', '/v1/library/container-tool'),
  installContainerTool: () => call<ContainerToolStatus>('POST', '/v1/library/container-tool/install', {}),
};

interface AppBridge {
  desktop?: boolean;
  openApp?: (id: string) => Promise<{ ok: boolean; error?: string }>;
}

/**
 * Open an installed app: in the Mac app, its own window (its own session, it stays on its own
 * address); in a browser, a new tab.
 */
export async function openApp(id: string): Promise<void> {
  const bridge = window.offivelle as AppBridge | undefined;
  if (bridge?.desktop && typeof bridge.openApp === 'function') {
    const r = await bridge.openApp(id);
    if (!r.ok) throw new Error(r.error ?? t('It didn’t open.'));
    return;
  }
  // The tab opens with the click (so it isn't blocked), then goes to the app once it has started.
  const tab = window.open('about:blank', '_blank');
  try {
    const { url } = await appsApi.open(id);
    if (tab) {
      tab.opener = null;
      tab.location.replace(url);
    } else window.open(url, '_blank', 'noopener');
  } catch (e) {
    tab?.close();
    throw e;
  }
}
