import type {
  Approval,
  InspectLibrary,
  InstalledItem,
  InstallPlan,
  SettingsChoice,
  UpdateInstalledSettings,
} from '@offivelle/protocol';
import { refused, unreachable } from '../../net/errors.ts';
import { type CatalogEntry, friendlyError, type LiveTool } from './model.ts';

/** A change to a tool's actions that waits for the owner (the tool is paused until then). */
export interface ToolReview {
  change: 'changed' | 'new';
  before?: { name: string; description: string };
  after: { name: string; title?: string; description: string };
}

/** A failed Library request: the daemon's status (0 = no answer) and its words, made plain. */
export class LibraryError extends Error {
  constructor(
    readonly status: number,
    readonly raw: string,
  ) {
    super(friendlyError(status, raw));
  }
}

async function call<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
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
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok)
    throw new LibraryError(res.status, refused(res.status, { error: json.error ?? json.message }).message);
  return json as T;
}

const at = (id: string) => `/v1/library/${encodeURIComponent(id)}`;

/** The Library's REST routes (daemon: apps/daemon/src/library/manager.ts). */
export const libraryApi = {
  /** `noBox`: why this computer cannot run what needs the safety box (absent where it can). */
  catalog: () => call<{ catalog: CatalogEntry[]; noBox?: string }>('GET', '/v1/library'),
  /** Check an item and get the plan to show. Nothing installs. */
  inspect: (input: InspectLibrary) => call<InstallPlan>('POST', '/v1/library/inspect', input),
  plan: (planId: string) => call<InstallPlan>('GET', `/v1/library/plans/${encodeURIComponent(planId)}`),
  install: (planId: string, settings: SettingsChoice, secrets: Record<string, string>) =>
    call<InstalledItem>('POST', '/v1/library/install', {
      planId,
      settings,
      ...(Object.keys(secrets).length ? { secrets } : {}),
    }),
  updateSettings: (id: string, patch: UpdateInstalledSettings) =>
    call<InstalledItem>('PATCH', `${at(id)}/settings`, patch),
  health: (id: string) => call<{ ok: boolean; detail?: string }>('GET', `${at(id)}/health`),
  /** Tools for agents: each action as the server describes it, and changes waiting for review. */
  tools: (id: string) =>
    call<{ tools: LiveTool[]; review: ToolReview[]; running: boolean }>('GET', `${at(id)}/tools`),
  /** The owner looked at the changes and accepts them (new actions start off). */
  acceptTools: (id: string) =>
    call<{ tools: LiveTool[] }>('POST', `${at(id)}/tools/review`, { accept: 'all' }),
  uninstall: (id: string) => call<{ kept: string[] }>('DELETE', at(id)),
  /** An agent's request: yes with the owner's settings from the sheet, or no. */
  decide: (
    approvalId: string,
    decision: 'approve' | 'deny',
    install?: { settings: SettingsChoice; secrets: Record<string, string> },
  ) =>
    call<Approval>('POST', `/v1/approvals/${encodeURIComponent(approvalId)}`, {
      decision,
      ...(install
        ? {
            install: {
              settings: install.settings,
              ...(Object.keys(install.secrets).length ? { secrets: install.secrets } : {}),
            },
          }
        : {}),
    }),
};
