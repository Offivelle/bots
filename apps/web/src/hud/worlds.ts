import { createStore } from 'zustand/vanilla';
import { tx } from '../i18n/index.ts';

/**
 * Several companies (the Mac app only): the companies and their projects, each project a world
 * of its own with its own daemon. The app (apps/desktop/src/main.ts, worldsList) gives names and
 * states only — never a path or a key.
 */

export type ProjectStatus =
  | 'starting'
  | 'running'
  | 'paused'
  | 'stopped'
  | 'crashed'
  | 'damaged'
  | 'elsewhere';

export interface ProjectInfo {
  id: string;
  name: string;
  /** The world that was here first (it can't be paused). */
  first: boolean;
  status: ProjectStatus;
}

export interface CompanyInfo {
  id: string;
  name: string;
  projects: ProjectInfo[];
}

export interface WorldsList {
  active: string | null;
  companies: CompanyInfo[];
}

type Result = { ok: boolean; id?: string; error?: string };

/** The Mac app's part of the bridge (apps/desktop/src/preload.ts). */
export interface WorldsBridge {
  list(): Promise<WorldsList | null>;
  open(id: string): Promise<boolean>;
  addCompany(company: string, project: string): Promise<Result>;
  addProject(companyId: string, project: string): Promise<Result>;
  pause(id: string): Promise<boolean>;
  resume(id: string): Promise<boolean>;
  rename(id: string, names: { company?: string; project?: string }): Promise<boolean>;
  onChanged(cb: () => void): () => void;
}

/** The bridge, when this page runs in the Mac app. */
export const worldsBridge = (): WorldsBridge | undefined =>
  (window.offivelle?.worlds as WorldsBridge | undefined) ?? undefined;

/** Whether the switcher is open (the menu bar's "Add a company or project…" opens it too). */
export const switcherStore = createStore<{ open: boolean }>(() => ({ open: false }));
export const openSwitcher = (open = true) => switcherStore.setState({ open });

/** A project's state in a few words (nothing for one that simply runs). */
export const STATUS_LABEL: Record<ProjectStatus, string> = {
  starting: tx('starting'),
  running: '',
  paused: tx('paused'),
  stopped: tx('paused'),
  crashed: tx('stopped — see the log'),
  damaged: tx('can’t be opened'),
  elsewhere: tx('open in another copy'),
};

/** The shown project and its company. */
export function current(list: WorldsList | null): { company?: CompanyInfo; project?: ProjectInfo } {
  for (const company of list?.companies ?? []) {
    const project = company.projects.find((p) => p.id === list?.active);
    if (project) return { company, project };
  }
  return {};
}

/** Whether there is more than one project (until then the title shows the company alone). */
export const several = (list: WorldsList | null) =>
  (list?.companies ?? []).reduce((n, c) => n + c.projects.length, 0) > 1;
