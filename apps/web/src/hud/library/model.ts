import type {
  InstalledItem,
  InstallPlan,
  LibraryKind,
  LibraryManifest,
  LibraryOption,
  SettingsChoice,
  Trust,
  UpdateInstalledSettings,
} from '@offivelle/protocol';
import { t, tp, tx } from '../../i18n/index.ts';

/**
 * The Library screen's logic, kept apart from the components so it can be tested: what each kind
 * is called, licenses and trust in plain words, errors in plain words, and the owner's settings
 * (who may use it, which brains, each action, the internet, options) going to and from the daemon.
 */

/** One entry of GET /v1/library. */
export interface CatalogEntry {
  manifest: LibraryManifest;
  trust: Trust;
  installed?: string;
}

export type Brain = 'claude' | 'codex' | 'ollama';
export type Access = 'auto' | 'ask' | 'off';

export const BRAINS: ReadonlyArray<{ id: Brain; label: string }> = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'ChatGPT (Codex)' },
  { id: 'ollama', label: tx('Local models') },
];

export const ACCESS_LABEL: Record<Access, string> = {
  auto: tx('On its own'),
  ask: tx('Asks you'),
  off: tx('Off'),
};

/** The kinds, in the order the tabs show them. */
export const KINDS: ReadonlyArray<{ id: LibraryKind; label: string; one: string; blurb: string }> = [
  {
    id: 'template',
    label: tx('Company templates'),
    one: tx('Company template'),
    blurb: tx('A ready-made team: departments, people, automations and memories.'),
  },
  {
    id: 'pack',
    label: tx('Art packs'),
    one: tx('Art pack'),
    blurb: tx('Looks for your people and objects for your rooms.'),
  },
  {
    id: 'mcp',
    label: tx('Tools for agents'),
    one: tx('Tool for agents'),
    blurb: tx('Small servers your agents call: files, search, databases, diagrams.'),
  },
  {
    id: 'skill',
    label: tx('Skills'),
    one: tx('Skill'),
    blurb: tx(
      'Ready know-how your agents follow when a task fits: writing plainly, checking a page, careful research.',
    ),
  },
  {
    id: 'cli',
    label: tx('Programs'),
    one: tx('Program'),
    blurb: tx('Programs your agents run: video, PDFs, reading text from pictures.'),
  },
  {
    id: 'app',
    label: tx('Apps'),
    one: tx('App'),
    blurb: tx('Full apps with a window: whiteboard, CRM, automations.'),
  },
];

const UNKNOWN_KIND = { id: 'template' as LibraryKind, label: tx('Other'), one: tx('Item'), blurb: '' };

export const kindInfo = (kind: LibraryKind) => KINDS.find((k) => k.id === kind) ?? UNKNOWN_KIND;

/** Kinds that agents use directly, so the owner decides who, which brains and which actions. */
export const usesRules = (kind: LibraryKind) =>
  kind === 'mcp' || kind === 'skill' || kind === 'cli' || kind === 'app';

// ── Versions and status ────────────────────────────────────────────────────

/** Compare "1.2.0" with "1.10.0" (a pre-release such as "1.0.0-beta" comes before "1.0.0"). */
export function compareVersions(a: string, b: string): number {
  const [ma = '', pa] = a.split('-', 2);
  const [mb = '', pb] = b.split('-', 2);
  const xa = ma.split('.').map((n) => Number(n) || 0);
  const xb = mb.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    const d = (xa[i] ?? 0) - (xb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (pa === pb) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  return pa < pb ? -1 : 1;
}

export type EntryStatus = 'new' | 'installing' | 'installed' | 'update' | 'error';

export function entryStatus(manifest: LibraryManifest, item?: InstalledItem): EntryStatus {
  if (!item) return 'new';
  if (item.status === 'installing') return 'installing';
  if (compareVersions(manifest.version, item.version) > 0) return 'update';
  if (item.status === 'error') return 'error';
  return 'installed';
}

// ── Licenses and trust ─────────────────────────────────────────────────────

/**
 * Fair-code: free to use and run yourself, but selling it as a service is limited (n8n's
 * Sustainable Use License, Elastic License, Business Source License, Commons Clause…).
 * "BSL-1.0" is the Boost license — open source — so only BSL-1.1 counts here.
 */
const FAIR_CODE =
  /sustainable[-\s]?use|^SUL-|n8n|elastic|^ELv?2|BUSL|^BSL-1\.1|commons[-\s]?clause|^FSL-|SSPL|fair[-\s]?code/i;

export const isFairCode = (spdx: string) =>
  spdx
    .split(/\s+(?:OR|AND|WITH)\s+/i)
    .map((l) => l.replace(/[()]/g, '').trim())
    .some((l) => FAIR_CODE.test(l));

export interface LicenseVerdict {
  tone: 'good' | 'warn' | 'bad' | 'plain';
  /** A short label next to the license id. */
  label: string;
  /** One sentence for the sheet. */
  explain: string;
}

/** `osi` comes from the daemon's check (plans); cards don't have it and only point out fair-code. */
export function licenseVerdict(spdx: string, osi?: boolean): LicenseVerdict {
  if (osi) return { tone: 'good', label: t('Open source'), explain: t('A standard open-source license.') };
  if (isFairCode(spdx))
    return {
      tone: 'warn',
      label: t('Fair-code'),
      explain: t(
        'Free to use and to run yourself, but selling it as a service is not allowed. Not open source by the strict definition.',
      ),
    };
  if (osi === false)
    return {
      tone: 'bad',
      label: t('Not open source'),
      explain: t('Not a standard open-source license. Read it before you rely on it.'),
    };
  return { tone: 'plain', label: '', explain: '' };
}

export const TRUST_LABEL: Record<Trust, string> = {
  official: tx('Official'),
  trusted: tx('Trusted publisher'),
  unsigned: tx('Not verified'),
};

// ── Browsing ───────────────────────────────────────────────────────────────

export interface Filter {
  kind: LibraryKind | 'all';
  category: string | null;
  query: string;
}

/** Ready-made teams first, then art, tools, skills, programs and apps; A to Z inside each. */
const kindOrder = (k: LibraryKind) => KINDS.findIndex((x) => x.id === k);

export function filterCatalog(entries: CatalogEntry[], f: Filter): CatalogEntry[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  const sorted = [...entries].sort(
    (a, b) =>
      kindOrder(a.manifest.kind) - kindOrder(b.manifest.kind) ||
      a.manifest.name.localeCompare(b.manifest.name),
  );
  return sorted.filter(({ manifest: m }) => {
    if (f.kind !== 'all' && m.kind !== f.kind) return false;
    if (f.category && m.category !== f.category) return false;
    if (words.length === 0) return true;
    const text = [
      m.name,
      m.summary,
      m.description ?? '',
      m.category ?? '',
      m.publisher.name,
      kindInfo(m.kind).one,
    ]
      .join(' ')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The categories under a tab, A to Z. */
export function categoriesOf(entries: CatalogEntry[], kind: LibraryKind | 'all'): string[] {
  const set = new Set<string>();
  for (const { manifest: m } of entries) {
    if ((kind === 'all' || m.kind === kind) && m.category) set.add(m.category);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export function formatBytes(n: number): string {
  if (n < 1024) return tp(n, '{n} byte', '{n} bytes');
  if (n < 1024 * 1024) return t('{size} KB', { size: String(Math.round(n / 1024)) });
  const mb = n / (1024 * 1024);
  return t('{size} MB', { size: mb < 10 ? mb.toFixed(1) : String(Math.round(mb)) });
}

// ── Links ──────────────────────────────────────────────────────────────────

/** A pasted link, made into what the daemon checks (GitHub for now). */
export function readLink(text: string): { git: string; ref?: string } | { error: string } {
  let link = text.trim();
  if (!link) return { error: t('Paste a link first.') };
  if (/npmjs\.com|^npm\s|pypi\.org|^pip\s/i.test(link))
    return { error: t('npm and Python packages come in a later version. Paste a GitHub link for now.') };
  const ssh = /^git@github\.com:([\w.-]+)\/([\w.-]+?)(\.git)?$/i.exec(link);
  if (ssh) link = `https://github.com/${ssh[1]}/${ssh[2]}`;
  if (/^github\.com\//i.test(link)) link = `https://${link}`;
  link = link.replace(/^http:\/\//i, 'https://');
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return {
      error: t('That isn’t a link. Paste the full address, like https://github.com/owner/project.'),
    };
  }
  if (url.protocol !== 'https:')
    return {
      error: t('Paste a full link that starts with https://, like https://github.com/owner/project.'),
    };
  if (url.hostname.toLowerCase() === 'github.com' || url.hostname.toLowerCase() === 'www.github.com') {
    const [owner, repo, tree, ref, ...rest] = url.pathname.split('/').filter(Boolean);
    if (!owner || !repo)
      return { error: t('Paste the link to a project, like https://github.com/owner/project.') };
    const git = `https://github.com/${owner}/${repo.replace(/\.git$/i, '')}`;
    if (tree === 'tree' && ref) {
      if (rest.length)
        return {
          error: t(
            'Paste the link to the whole project ({link}). Links to a folder inside a project come later.',
            { link: git },
          ),
        };
      return { git, ref };
    }
    return { git };
  }
  // Another git host: the daemon decides whether it can read it.
  return { git: `${url.origin}${url.pathname.replace(/\/+$/, '')}` };
}

// ── Errors in plain words ──────────────────────────────────────────────────

const COMING_SOON: Record<string, string> = {
  template: tx('Coming soon in this version: company templates can’t be installed yet.'),
  pack: tx('Coming soon in this version: art packs can’t be installed yet.'),
  mcp: tx('Coming soon in this version: tools for agents can’t be installed yet.'),
  skill: tx('Coming soon in this version: skills can’t be installed yet.'),
  cli: tx('Coming soon in this version: programs can’t be installed yet.'),
  app: tx('Coming soon in this version: apps can’t be installed yet.'),
};

/** What went wrong, for an owner who doesn't read error codes. `status` 0 = no answer at all. */
export function friendlyError(status: number, message: string): string {
  const m = message.replace(/^Error:\s*/, '').trim();
  if (status === 0) return t('Offivelle Bots isn’t answering. Check that it’s running, then try again.');
  if (status === 401) return t('You’re signed out. Open Offivelle Bots again from the app.');
  if (status === 410) return t('That check expired (checks last an hour). Look at the item again.');
  if (status === 501) {
    const kind = /“(\w+)”|"(\w+)"/.exec(m);
    return t(
      COMING_SOON[kind?.[1] ?? kind?.[2] ?? ''] ??
        tx('Coming soon in this version: things like this can’t be installed yet.'),
    );
  }
  if (/no Offivelle Bots manifest|nothing here recognises/i.test(m))
    return t(
      'We couldn’t tell what this is. A project needs an Offivelle Bots file (offivelle.json), or to be a tool, skill, program or app Offivelle Bots knows (more kinds are coming soon).',
    );
  if (/no download for/i.test(m)) return t('There is no download of it for this computer.');
  if (/changed after it was signed|does not match its hash|tampered/i.test(m))
    return t('Its files don’t match what was published, so Offivelle Bots stopped. Don’t install it.');
  if (/https only|invalid url|invalid_format/i.test(m))
    return t('Paste a full link that starts with https://, like https://github.com/owner/project.');
  if (status === 404 && /in the Library/i.test(m)) return t('That item isn’t in the Library any more.');
  if (
    /fatal:|Command failed|ls-remote|repository not found|could not read|unable to access|couldn't find|no such ref|not a git/i.test(
      m,
    )
  )
    return t(
      'We couldn’t open that project. Check the link: it has to be a public project you can open in a browser.',
    );
  if (/larger than/i.test(m)) return t('It’s too big to install (over 200 MB).');
  return m ? `${m[0]?.toUpperCase()}${m.slice(1)}` : t('Something went wrong. Try again.');
}

// ── Actions (per-action access) ────────────────────────────────────────────

export interface ActionInfo {
  name: string;
  label: string;
  hint?: string;
  /** What it starts as when the owner hasn't chosen. */
  initial: Access;
}

export const humanize = (name: string) => {
  const t = name
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  return t ? `${t[0]?.toUpperCase()}${t.slice(1).toLowerCase()}` : name;
};

/**
 * The actions an item lists (from its plan or manifest: `actions` or `tools`, as names or
 * { name, title?, description?, readOnly?, destructive? }). Reading runs on its own, changing
 * asks you, deleting is off.
 */
export function actionsOf(plan: InstallPlan): ActionInfo[] {
  const own = (plan as InstallPlan & { actions?: unknown }).actions;
  return Array.isArray(own) ? parseActions(own) : actionsOfManifest(plan.manifest);
}

export function actionsOfManifest(manifest: LibraryManifest): ActionInfo[] {
  const raw = [manifest.spec.actions, manifest.spec.tools].find((l) => Array.isArray(l));
  if (Array.isArray(raw)) return parseActions(raw);
  // Tools for agents: { name: { readOnly?, access? } }, the publisher's reviewed starting access.
  const tools = manifest.spec.tools;
  if (!tools || typeof tools !== 'object') return [];
  return Object.entries(tools as Record<string, { readOnly?: unknown; access?: unknown }>).map(
    ([name, t]): ActionInfo => ({
      name,
      label: humanize(name),
      initial:
        t?.access === 'auto' || t?.access === 'ask' || t?.access === 'off'
          ? t.access
          : t?.readOnly === true
            ? 'auto'
            : 'ask',
    }),
  );
}

/** An installed tool's actions as its server describes them now (GET /v1/library/:id/tools). */
export interface LiveTool {
  name: string;
  title?: string;
  description: string;
  defaultAccess: Access;
  paused?: 'changed' | 'new';
}

export const actionsOfTools = (tools: LiveTool[]): ActionInfo[] =>
  tools.map((t) => ({
    name: t.name,
    label: t.title || humanize(t.name),
    ...(t.description ? { hint: t.description.slice(0, 160) } : {}),
    initial: t.defaultAccess,
  }));

function parseActions(raw: unknown[]): ActionInfo[] {
  const out: ActionInfo[] = [];
  for (const a of raw) {
    if (typeof a === 'string' && a.trim()) {
      out.push({ name: a, label: humanize(a), initial: 'ask' });
      continue;
    }
    if (!a || typeof a !== 'object') continue;
    const o = a as {
      name?: unknown;
      title?: unknown;
      description?: unknown;
      readOnly?: unknown;
      destructive?: unknown;
    };
    if (typeof o.name !== 'string' || !o.name.trim()) continue;
    out.push({
      name: o.name,
      label: typeof o.title === 'string' && o.title ? o.title : humanize(o.name),
      ...(typeof o.description === 'string' && o.description ? { hint: o.description.slice(0, 160) } : {}),
      initial: o.destructive === true ? 'off' : o.readOnly === true ? 'auto' : 'ask',
    });
  }
  const seen = new Set<string>();
  return out.filter((a) => !seen.has(a.name) && seen.add(a.name));
}

// ── The owner's settings ───────────────────────────────────────────────────

export interface Draft {
  who: 'everyone' | 'some';
  agents: string[];
  departments: string[];
  brains: Brain[];
  access: Record<string, Access>;
  network: boolean;
  options: Record<string, string | number | boolean>;
  /** Typed once while installing; never shown again. */
  secrets: Record<string, string>;
}

const ALL_BRAINS: Brain[] = ['claude', 'codex', 'ollama'];

function optionDefaults(options: LibraryOption[]): Draft['options'] {
  const out: Draft['options'] = {};
  for (const o of options) if (o.type !== 'secret' && o.default !== undefined) out[o.key] = o.default;
  return out;
}

/**
 * Settings to start from, before installing. From the catalog: everyone may use it. From the
 * internet: nobody until the owner chooses (the agent who asked for it is suggested). An update
 * keeps the installed settings; actions that are new in the update start off.
 */
export function draftForPlan(
  plan: InstallPlan,
  opts: { fromInternet: boolean; requestedBy?: string; installed?: InstalledItem },
): Draft {
  const actions = actionsOf(plan);
  const before = opts.installed?.settings;
  if (before) {
    const access: Draft['access'] = {};
    for (const a of actions) access[a.name] = before.access?.[a.name] ?? 'off';
    const restricted = !!before.agents || !!before.departments;
    return {
      who: restricted ? 'some' : 'everyone',
      agents: before.agents ?? [],
      departments: before.departments ?? [],
      brains: before.brains?.length ? [...before.brains] : [...ALL_BRAINS],
      access,
      network: before.network,
      options: { ...optionDefaults(plan.manifest.options), ...before.options },
      secrets: {},
    };
  }
  return {
    who: opts.fromInternet ? 'some' : 'everyone',
    agents: opts.fromInternet && opts.requestedBy ? [opts.requestedBy] : [],
    departments: [],
    brains: [...ALL_BRAINS],
    access: Object.fromEntries(actions.map((a) => [a.name, a.initial])),
    network: plan.manifest.permissions.network,
    options: optionDefaults(plan.manifest.options),
    secrets: {},
  };
}

/** The installed item's settings, to change them. */
export function draftForItem(item: InstalledItem): Draft {
  const s = item.settings;
  return {
    who: s.agents || s.departments ? 'some' : 'everyone',
    agents: s.agents ?? [],
    departments: s.departments ?? [],
    brains: s.brains?.length ? [...s.brains] : [...ALL_BRAINS],
    access: { ...(s.access ?? {}) },
    network: s.network,
    options: { ...s.options },
    secrets: {},
  };
}

/**
 * Actions to show for an installed item: what its server says (tools for agents), else what its
 * manifest lists, and what its settings know.
 */
export function itemActions(
  item: InstalledItem,
  manifest?: LibraryManifest,
  live?: LiveTool[],
): ActionInfo[] {
  const listed = live?.length ? actionsOfTools(live) : manifest ? actionsOfManifest(manifest) : [];
  const known = Object.keys(item.settings.access ?? {})
    .filter((name) => !listed.some((a) => a.name === name))
    .map((name): ActionInfo => ({ name, label: humanize(name), initial: 'ask' }));
  return [...listed, ...known];
}

/** Option fields for an installed item: its manifest's, or (not in the Library any more) what it has. */
export function itemOptions(item: InstalledItem, manifest?: LibraryManifest): LibraryOption[] {
  if (manifest) return manifest.options;
  return Object.entries(item.settings.options).map(([key, v]) => ({
    key,
    label: humanize(key),
    type: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string',
  }));
}

const allBrains = (b: Brain[]) => ALL_BRAINS.every((x) => b.includes(x));

/** A number field holds the text while it's typed ("1."), and becomes a number when sent. */
function typed(
  o: LibraryOption,
  v: string | number | boolean | undefined,
): string | number | boolean | undefined {
  if (v === undefined || v === '') return undefined;
  if (o.type === 'number' && typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return v;
}

/** What goes with an install (POST /v1/library/install, or approving an agent's request). */
export function installChoice(
  draft: Draft,
  kind: LibraryKind,
  options: LibraryOption[],
): { settings: SettingsChoice; secrets: Record<string, string> } {
  const plain: Draft['options'] = {};
  const secrets: Record<string, string> = {};
  for (const o of options) {
    if (o.type === 'secret') {
      const v = draft.secrets[o.key]?.trim();
      if (v) secrets[o.key] = v;
    } else {
      const v = typed(o, draft.options[o.key]);
      if (v !== undefined) plain[o.key] = v;
    }
  }
  const settings: SettingsChoice = { options: plain };
  if (usesRules(kind)) {
    settings.network = draft.network;
    if (draft.who === 'some') {
      settings.agents = [...draft.agents];
      settings.departments = [...draft.departments];
    }
    if (!allBrains(draft.brains)) settings.brains = [...draft.brains];
    if (Object.keys(draft.access).length) settings.access = { ...draft.access };
  }
  return { settings, secrets };
}

/** A change to an installed item (PATCH): `null` = everyone / every brain again. */
export function settingsPatch(
  draft: Draft,
  kind: LibraryKind,
  options: LibraryOption[],
): UpdateInstalledSettings {
  const plain: Draft['options'] = {};
  for (const [k, raw] of Object.entries(draft.options)) {
    const o = options.find((x) => x.key === k);
    if (o?.type === 'secret') continue;
    const v = o ? typed(o, raw) : raw === '' ? undefined : raw;
    if (v !== undefined) plain[k] = v;
  }
  if (!usesRules(kind)) return { options: plain };
  return {
    options: plain,
    network: draft.network,
    agents: draft.who === 'some' ? [...draft.agents] : null,
    departments: draft.who === 'some' ? [...draft.departments] : null,
    brains: allBrains(draft.brains) ? null : [...draft.brains],
    ...(Object.keys(draft.access).length ? { access: { ...draft.access } } : {}),
  };
}

/** Options the owner still has to fill in (keys only while installing). */
export function missingOptions(draft: Draft, options: LibraryOption[], installing: boolean): string[] {
  return options
    .filter((o) => {
      if (!o.required) return false;
      if (o.type === 'secret') return installing && !draft.secrets[o.key]?.trim();
      return typed(o, draft.options[o.key]) === undefined;
    })
    .map((o) => o.label);
}

/** "Nobody yet" when the owner limited it to some and picked no one. */
export const nobody = (d: Draft) => d.who === 'some' && d.agents.length === 0 && d.departments.length === 0;

// ── What an installed item made ────────────────────────────────────────────

/** "3 people", in the owner's language (unknown kinds: their key in plain words). */
function madeCount(key: string, n: number): string {
  switch (key) {
    case 'departments':
      return tp(n, '{n} department', '{n} departments');
    case 'agents':
      return tp(n, '{n} person', '{n} people');
    case 'automations':
      return tp(n, '{n} automation', '{n} automations');
    case 'memories':
      return tp(n, '{n} company memory', '{n} company memories');
    case 'looks':
      return tp(n, '{n} look', '{n} looks');
    case 'decor':
      return tp(n, '{n} object', '{n} objects');
    default:
      return `${n} ${humanize(key).toLowerCase()}`;
  }
}

/** "3 people (Nora, Sami, Lea) · 1 automation · 2 company memories". */
export function describeMade(
  made: Record<string, string[]>,
  names: { agents?: Record<string, { name: string }>; departments?: Record<string, { name: string }> } = {},
): string[] {
  const out: string[] = [];
  for (const [key, ids] of Object.entries(made)) {
    if (!ids.length) continue;
    const lookup = key === 'agents' ? names.agents : key === 'departments' ? names.departments : undefined;
    const known = lookup ? ids.map((id) => lookup[id]?.name).filter((n): n is string => !!n) : [];
    out.push(`${madeCount(key, ids.length)}${known.length ? ` (${known.join(', ')})` : ''}`);
  }
  return out;
}
