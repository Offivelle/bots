import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Several companies: the desktop app's list of worlds (worlds.json, next to prefs.json). A
 * company has projects, and every project is a complete world — its own data folder, vault, CEO
 * and team, run by its own daemon, all of them at the same time.
 *
 * The world that was here before stays exactly as it was ("legacy": its usual data folder, its
 * remembered vault, no world id), so nothing of it moves or is renamed.
 */

export interface Company {
  id: string;
  name: string;
}

export interface WorldEntry {
  id: string;
  /** The world from before several companies: started exactly as before (no world id). */
  legacy?: boolean;
  companyId: string;
  /** The project's name, shown under the company's. */
  project: string;
  /** Its data folder; null = the usual one (OFFIVELLE_HOME, or ~/.offivelle). */
  home: string | null;
  /** Its vault; null = the one the daemon remembers. */
  vault: string | null;
  /** Its ports, kept so its page (and what it remembers there) stays at one address. */
  ports: { daemon: number; web: number } | null;
  /** Stopped by the owner: its daemon doesn't run until resumed. */
  paused: boolean;
}

export interface Registry {
  version: 1;
  /** The world the window shows. */
  active: string;
  companies: Company[];
  worlds: WorldEntry[];
}

/** Where the first world's daemon starts looking for ports; every other world gets the next pair of ten. */
export const FIRST_PORT = 7430;
const ID = /^[a-z0-9]{6}$/;

/** A new id, six letters and digits (it goes into cookie, container and branch names). */
export function newId(taken: Iterable<string> = []): string {
  const used = new Set(taken);
  for (;;) {
    const id = Array.from(randomBytes(6), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
    if (!used.has(id) && /[a-z]/.test(id)) return id;
  }
}

/** The registry for a computer that had one world so far: one company, one project. */
export function adoptLegacy(companyName?: string): Registry {
  const company = { id: newId(), name: companyName?.trim() || 'My company' };
  const world: WorldEntry = {
    id: newId([company.id]),
    legacy: true,
    companyId: company.id,
    project: 'Main',
    home: null,
    vault: null,
    ports: null,
    paused: false,
  };
  return { version: 1, active: world.id, companies: [company], worlds: [world] };
}

const isPorts = (p: unknown): p is { daemon: number; web: number } =>
  !!p &&
  typeof p === 'object' &&
  Number.isInteger((p as { daemon: unknown }).daemon) &&
  Number.isInteger((p as { web: unknown }).web);

/** A registry read from disk, or null when it isn't a whole, sensible one. */
export function parseRegistry(text: string): Registry | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const r = raw as Partial<Registry>;
  if (r?.version !== 1 || !Array.isArray(r.companies) || !Array.isArray(r.worlds)) return null;
  const companies = r.companies.filter(
    (c): c is Company => !!c && ID.test(c.id) && typeof c.name === 'string' && c.name.trim() !== '',
  );
  const known = new Set(companies.map((c) => c.id));
  const worlds = r.worlds.filter(
    (w): w is WorldEntry =>
      !!w &&
      ID.test(w.id) &&
      known.has(w.companyId) &&
      typeof w.project === 'string' &&
      (w.home === null || typeof w.home === 'string') &&
      (w.vault === null || typeof w.vault === 'string') &&
      (w.ports === null || isPorts(w.ports)) &&
      typeof w.paused === 'boolean',
  );
  if (worlds.length === 0 || worlds.filter((w) => w.legacy).length > 1) return null;
  const active = worlds.some((w) => w.id === r.active) ? (r.active as string) : (worlds[0] as WorldEntry).id;
  return { version: 1, active, companies, worlds };
}

/**
 * The registry on disk, or null when there is none yet. A damaged one is set aside (never thrown
 * away) as worlds.json.broken-<time>, and the caller adopts the first world again.
 */
export function loadRegistry(file: string, now = Date.now()): Registry | null {
  if (!existsSync(file)) return null;
  const reg = parseRegistry(readFileSync(file, 'utf8'));
  if (reg) return reg;
  renameSync(file, `${file}.broken-${now}`);
  return null;
}

/** Saved whole or not at all (a crash halfway leaves the old file). */
export function saveRegistry(file: string, reg: Registry): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(reg, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

/** The first free pair of ports from 7430, one pair every 10, that no world uses. */
export function nextPorts(reg: Registry, first = FIRST_PORT): { daemon: number; web: number } {
  const used = new Set(reg.worlds.flatMap((w) => (w.ports ? [w.ports.daemon] : [])));
  // The first world without stored ports starts at the usual pair.
  if (reg.worlds.some((w) => w.legacy && !w.ports)) used.add(first);
  for (let daemon = first; daemon < first + 200; daemon += 10)
    if (!used.has(daemon)) return { daemon, web: daemon + 1 };
  throw new Error('no free ports for another world');
}

/**
 * The world's Tailscale HTTPS port for the phone link: 443 for the first world, and one for each
 * other world from 8443 (they share this computer's Tailscale name).
 */
export function phonePort(w: WorldEntry): number {
  if (w.legacy || !w.ports) return 443;
  return 8443 + Math.max(0, Math.round((w.ports.daemon - FIRST_PORT) / 10));
}

/** A company or project name made safe for a folder name. */
export function safeName(s: string): string {
  return (
    s
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters never go in a folder name
      .replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .slice(0, 60)
      .trim() || 'Untitled'
  );
}

/** A new world's vault: a folder of its own next to the others, never inside another vault. */
export function vaultFolder(
  base: string,
  company: string,
  project: string,
  exists: (path: string) => boolean = existsSync,
): string {
  const name = `Offivelle Vault – ${safeName(company)} – ${safeName(project)}`;
  let path = join(base, name);
  for (let n = 2; exists(path); n++) path = join(base, `${name} ${n}`);
  return path;
}

/**
 * A new project, in an existing company (`company: { id }`) or a new one (`company: { name }`).
 * Returns the new registry; the caller creates its folders and starts its daemon.
 */
export function addWorld(
  reg: Registry,
  opts: {
    company: { id: string } | { name: string };
    project: string;
    /** Where data folders live: the new one goes in <homeBase>/worlds/<id>. */
    homeBase: string;
    /** Where vaults live, side by side. */
    vaultBase: string;
    exists?: (path: string) => boolean;
  },
): { reg: Registry; world: WorldEntry; company: Company } {
  const project = opts.project.trim().slice(0, 60);
  if (!project) throw new Error('give the project a name');
  const taken = [...reg.companies.map((c) => c.id), ...reg.worlds.map((w) => w.id)];
  let company: Company;
  let companies = reg.companies;
  if ('id' in opts.company) {
    const found = reg.companies.find((c) => 'id' in opts.company && c.id === opts.company.id);
    if (!found) throw new Error('that company is not here');
    company = found;
  } else {
    const name = opts.company.name.trim().slice(0, 60);
    if (!name) throw new Error('give the company a name');
    company = { id: newId(taken), name };
    companies = [...companies, company];
    taken.push(company.id);
  }
  if (reg.worlds.some((w) => w.companyId === company.id && w.project.toLowerCase() === project.toLowerCase()))
    throw new Error(`${company.name} already has a project called ${project}`);
  const id = newId(taken);
  const world: WorldEntry = {
    id,
    companyId: company.id,
    project,
    home: join(opts.homeBase, 'worlds', id),
    vault: vaultFolder(opts.vaultBase, company.name, project, opts.exists),
    ports: nextPorts(reg),
    paused: false,
  };
  return { reg: { ...reg, companies, worlds: [...reg.worlds, world] }, world, company };
}

/** The companies with their projects, in the order they were added (switcher and menu bar). */
export function grouped(reg: Registry): Array<{ company: Company; worlds: WorldEntry[] }> {
  return reg.companies
    .map((company) => ({ company, worlds: reg.worlds.filter((w) => w.companyId === company.id) }))
    .filter((g) => g.worlds.length > 0);
}
