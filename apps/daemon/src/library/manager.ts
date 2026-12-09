import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  type InspectLibrary,
  type InstalledItem,
  type InstalledSettings,
  type InstallPlan,
  type LibraryKind,
  LibraryManifest,
  libraryId,
  type SettingsChoice,
  SYSTEM_AGENT_ID,
  type Trust,
  type UpdateInstalledSettings,
  type WorldState,
} from '@offivelle/protocol';
import { paths, resourcesRoot } from '@offivelle/runtime';
import type { z } from 'zod';
import { HttpError } from '../company.ts';
import { patchSecret } from '../connectors/store.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import {
  copyListed,
  fetchFile,
  fetchGit,
  fetchNpm,
  findInstallScripts,
  isAgentConfig,
  listFiles,
  resolveRef,
} from './fetch.ts';
import { freshnessWarning } from './freshness.ts';
import { osvCheck } from './osv.ts';
import { checkSignature } from './signing.ts';
import { readTeamFile } from './teamfile.ts';

/** Context a kind's handler gets. */
export interface HandlerContext {
  /** The checked copy of the item's files. */
  dir: string;
  state: WorldState;
  manifest: LibraryManifest;
}

/**
 * What each kind of item does when installed. The core checks, pins and records; handlers do
 * the work (templates open departments and hire; the Install section's handlers add tools…).
 */
export interface LibraryHandler<S = unknown> {
  kind: LibraryKind;
  /** The shape of `manifest.spec` for this kind. */
  spec: z.ZodType<S>;
  /** Plain steps for the "before you install" sheet (and anything worth a warning). */
  plan(
    spec: S,
    ctx: HandlerContext,
  ): { steps: string[]; warnings?: string[]; read?: Array<{ title: string; text: string }> };
  install(
    spec: S,
    ctx: HandlerContext & { item: InstalledItem; secrets: Record<string, string> },
    /** `askAgain`: the owner's "always allow" choices are dropped (a program whose file changed). */
  ): Promise<{ made: Record<string, string[]>; askAgain?: boolean }>;
  /**
   * Undo what installing made; returns what was kept on purpose (shown to the owner). The
   * owner's data stays unless they asked to delete it too (`deleteData`).
   */
  uninstall(
    item: InstalledItem,
    ctx: { state: WorldState; deleteData?: boolean },
  ): Promise<{ kept: string[] }>;
  /** Apps: run only while used. */
  start?(item: InstalledItem): Promise<void>;
  stop?(item: InstalledItem): Promise<void>;
  health?(item: InstalledItem): Promise<{ ok: boolean; detail?: string }>;
  /** Recognise a git repository that has no Offivelle Bots manifest (e.g. a SKILL.md, an MCP server). */
  detect?(dir: string, source: { url: string; commit: string; skill?: string }): LibraryManifest | null;
}

interface Pending {
  plan: InstallPlan;
  dir: string;
  expires: number;
}

/** Open-source licenses the owner can rely on (anything else is pointed out). */
const OSI = new Set([
  'MIT',
  'MIT-0',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'MPL-2.0',
  'GPL-2.0-only',
  'GPL-2.0-or-later',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'LGPL-2.1-only',
  'LGPL-2.1-or-later',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
  'Unlicense',
  'Zlib',
  'EPL-2.0',
  'BSL-1.0',
  '0BSD',
  'CC0-1.0',
  'CC-BY-4.0',
]);

const PLAN_TTL_MS = 60 * 60_000;
const newPlanId = () => `plan-${randomBytes(6).toString('hex')}`;

/**
 * The Library: the catalog of things to install, checking (pin, hashes, signature, license,
 * install scripts) before anything happens, the owner's OK, and what is installed.
 */
/**
 * Items installed before the rename keep their files in folders named by the old id
 * (myworld.…). They take the new name once, so the item and its data are found under it.
 */
export function moveOldItemFolders(home = paths().home): void {
  for (const dir of [join(home, 'library', 'items'), join(home, 'library', 'data'), join(home, 'apps')]) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith('myworld.')) continue;
      const next = join(dir, libraryId(name));
      if (existsSync(next)) continue;
      try {
        renameSync(join(dir, name), next);
      } catch {
        /* stays under the old name; it is read from there */
      }
    }
  }
}

export class Library {
  private readonly handlers = new Map<LibraryKind, LibraryHandler<unknown>>();
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly log: EventLog,
    private readonly hub: Hub,
  ) {
    moveOldItemFolders();
  }

  register<S>(handler: LibraryHandler<S>): void {
    this.handlers.set(handler.kind, handler as LibraryHandler<unknown>);
  }

  private get state() {
    return this.log.state;
  }

  private root = () => join(paths().home, 'library');

  private save(item: InstalledItem, text?: string) {
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        ...(text ? { text } : {}),
        data: { change: { op: 'library.upsert', item: { ...item, updatedAt: Date.now() } } },
      }),
    );
  }

  // ── The catalog ──────────────────────────────────────────────────────────

  private catalogDir = () => join(resourcesRoot(), 'world', 'library');

  /** Items that ship with Offivelle Bots (world/library/<id>/manifest.json + their files). */
  catalog(): Array<{ manifest: LibraryManifest; trust: Trust; installed?: string }> {
    const dir = this.catalogDir();
    if (!existsSync(dir)) return [];
    const out: Array<{ manifest: LibraryManifest; trust: Trust; installed?: string }> = [];
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name, 'manifest.json');
      if (!existsSync(file)) continue;
      const parsed = LibraryManifest.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (!parsed.success) continue;
      let trust: Trust = 'unsigned';
      try {
        trust = checkSignature(parsed.data).trust;
      } catch {
        continue; // tampered: not offered
      }
      const installed = this.state.installed[parsed.data.id]?.version;
      out.push({ manifest: parsed.data, trust, ...(installed ? { installed } : {}) });
    }
    return out;
  }

  /** The catalog folder of an item, by its id ("offivelle.research-desk") or folder name. */
  private catalogFolder(ref: string): string | undefined {
    const dir = this.catalogDir();
    if (!existsSync(dir)) return undefined;
    const plain = ref.replace(/[^a-z0-9.-]/g, '');
    if (plain && existsSync(join(dir, plain, 'manifest.json'))) return join(dir, plain);
    for (const name of readdirSync(dir)) {
      try {
        const m = JSON.parse(readFileSync(join(dir, name, 'manifest.json'), 'utf8')) as { id?: string };
        if (m.id === ref) return join(dir, name);
      } catch {
        // not an item
      }
    }
    return undefined;
  }

  // ── Checking before installing ───────────────────────────────────────────

  /** Check an item and prepare the plan the owner reads. Nothing is installed. */
  async inspect(input: InspectLibrary): Promise<InstallPlan> {
    for (const [id, p] of this.pending) if (p.expires < Date.now()) this.drop(id);
    const planId = newPlanId();
    const dir = join(this.root(), 'quarantine', planId);
    mkdirSync(dir, { recursive: true });
    try {
      let manifest: LibraryManifest;
      let bytes = 0;
      let installScripts: string[] = [];
      const leftOut: string[] = [];
      /** What a team file had that a team here does not take over. */
      const notBrought: string[] = [];
      let from: string | undefined;
      if ('catalogId' in input) {
        from = this.catalogFolder(input.catalogId);
        if (!from) throw new HttpError(404, `no "${input.catalogId}" in the Library`);
        manifest = LibraryManifest.parse(JSON.parse(readFileSync(join(from, 'manifest.json'), 'utf8')));
      } else if ('team' in input) {
        // A team file: read into an ordinary template, with its notes as files beside it.
        const team = readTeamFile(input.team.name, input.team.text);
        from = join(dir, 'team');
        for (const [path, body] of Object.entries(team.files)) {
          mkdirSync(dirname(join(from, path)), { recursive: true });
          writeFileSync(join(from, path), body);
        }
        mkdirSync(from, { recursive: true });
        manifest = LibraryManifest.parse(team.manifest);
        notBrought.push(...team.leftOut);
      } else if ('manifest' in input) {
        const parsed = LibraryManifest.safeParse(input.manifest);
        if (!parsed.success)
          throw new HttpError(400, `not a valid manifest: ${parsed.error.issues[0]?.message}`);
        manifest = parsed.data;
        if (manifest.source.type === 'inline')
          throw new HttpError(400, 'an inline item has to come with its files');
      } else {
        // A git link: pin it to the commit it points at now, then read its manifest (or let a handler recognise it).
        const commit = resolveRef(input.git, input.ref);
        const repo = join(dir, 'repo');
        fetchGit(input.git, commit, repo);
        // offivelle.json; repositories made before the rename may still have myworld.json.
        const file =
          [join(repo, 'offivelle.json'), join(repo, 'myworld.json')].find((f) => existsSync(f)) ?? '';
        if (file) {
          manifest = LibraryManifest.parse(JSON.parse(readFileSync(file, 'utf8')));
          if (manifest.source.type !== 'git' || manifest.source.commit !== commit) {
            manifest = { ...manifest, source: { type: 'git', url: input.git, commit } };
          }
        } else {
          const found = [...this.handlers.values()]
            .map((h) =>
              h.detect?.(repo, { url: input.git, commit, ...(input.skill ? { skill: input.skill } : {}) }),
            )
            .find((m) => !!m);
          if (!found)
            throw new HttpError(
              422,
              'That repository has no Offivelle Bots manifest (offivelle.json), and nothing here recognises it.',
            );
          manifest = found;
        }
        from = repo;
      }

      const handler = this.handlers.get(manifest.kind);
      if (!handler)
        throw new HttpError(501, `“${manifest.kind}” items can't be installed in this version yet`);
      const signed = checkSignature(manifest); // throws when tampered
      const bundle = join(dir, 'bundle');
      mkdirSync(bundle, { recursive: true });
      const src = manifest.source;
      switch (src.type) {
        case 'inline':
          if (!from) throw new HttpError(400, 'an inline item has to come with its files');
          bytes = copyListed(manifest, from, bundle);
          break;
        case 'git': {
          const repo = from ?? join(dir, 'repo');
          if (!from) fetchGit(src.url, src.commit, repo);
          const base = src.path ? join(repo, src.path) : repo;
          if (manifest.files?.length) bytes = copyListed(manifest, base, bundle);
          else {
            // Plain files only: no git data, no links, and never agent/editor config (it acts as code).
            for (const rel of listFiles(base)) {
              if (isAgentConfig(rel)) {
                leftOut.push(rel);
                continue;
              }
              mkdirSync(dirname(join(bundle, rel)), { recursive: true });
              copyFileSync(join(base, rel), join(bundle, rel));
              bytes += statSync(join(bundle, rel)).size;
            }
          }
          installScripts = findInstallScripts(bundle);
          break;
        }
        case 'npm': {
          const r = fetchNpm(src.name, src.version, src.integrity, bundle);
          installScripts = r.scripts;
          break;
        }
        case 'release': {
          const asset = src.assets.find((a) => a.platform === process.platform && a.arch === process.arch);
          if (!asset) throw new HttpError(422, `no download for ${process.platform}/${process.arch}`);
          bytes = await fetchFile(
            asset.url,
            asset.sha256,
            join(bundle, asset.url.split('/').pop() || 'download'),
          );
          break;
        }
        case 'mcpb':
          bytes = await fetchFile(src.url, src.sha256, join(bundle, 'bundle.mcpb'));
          break;
        case 'pypi':
        case 'oci':
          // Fetched by their handler at install time, by exact version / digest.
          break;
      }

      const spec = handler.spec.safeParse(manifest.spec);
      if (!spec.success)
        throw new HttpError(
          400,
          `its ${manifest.kind} details are not valid: ${spec.error.issues[0]?.message}`,
        );
      const own = handler.plan(spec.data, { dir: bundle, state: this.state, manifest });
      const p = manifest.permissions;
      const access = [
        ...(p.network ? ['Uses the internet'] : []),
        ...(p.shell ? ['Runs programs'] : []),
        ...p.files.map((f) => `Changes files in ${f}`),
        ...p.connectors.map((c) => `Works with your connected app: ${c}`),
      ];
      // Known malware or security holes in this exact version (osv.dev).
      const [osv, fresh] = await Promise.all([osvCheck(manifest.source), freshnessWarning(manifest.source)]);
      if (osv?.malware.length)
        throw new HttpError(
          422,
          `This version is reported as malware (${osv.malware.slice(0, 3).join('; ')}). Offivelle Bots won't install it.`,
        );
      const spdx = manifest.license.trim();
      const osi = spdx.split(/\s+(?:OR|AND)\s+/).every((l) => OSI.has(l.replace(/[()]/g, '')));
      const warnings = [
        ...(manifest.caution ? [manifest.caution] : []),
        ...(signed.trust === 'unsigned' ? [signed.why] : []),
        ...(osi ? [] : [`Its license (${spdx}) is not a standard open-source license — read it first.`]),
        ...(installScripts.length
          ? ['It runs code while installing (listed below) — Offivelle Bots does not run it for you.']
          : []),
        ...(own.warnings ?? []),
        ...(osv?.problems.length
          ? [
              `Known security problems in this version: ${osv.problems.slice(0, 4).join('; ')}${osv.problems.length > 4 ? ` and ${osv.problems.length - 4} more` : ''}.`,
            ]
          : []),
        ...(osv?.unchecked ? [`Not checked for known malware: ${osv.unchecked}.`] : []),
        ...(fresh ? [fresh] : []),
        ...(notBrought.length ? [`Not brought over from the file: ${notBrought.join('; ')}.`] : []),
        ...(leftOut.length
          ? [
              `Left out ${leftOut.length} agent/editor config file${leftOut.length === 1 ? '' : 's'} (${leftOut.slice(0, 3).join(', ')}${leftOut.length > 3 ? '…' : ''}) — they act as settings or instructions for agents.`,
            ]
          : []),
      ];
      const installed = this.state.installed[manifest.id];
      const plan: InstallPlan = {
        planId,
        manifest,
        trust: signed.trust,
        trustWhy: signed.why,
        ...(own.read?.length
          ? {
              read: own.read
                .slice(0, 40)
                .map((r) => ({ title: r.title.slice(0, 160), text: r.text.slice(0, 24_000) })),
            }
          : {}),
        license: { spdx, osi },
        pinned: pinnedText(manifest),
        bytes,
        installScripts,
        access: access.length ? access : ['Nothing beyond Offivelle Bots itself'],
        steps: own.steps,
        warnings,
        ...(installed ? { changes: this.changes(installed, manifest) } : {}),
      };
      this.pending.set(planId, { plan, dir, expires: Date.now() + PLAN_TTL_MS });
      return plan;
    } catch (err) {
      rmSync(dir, { recursive: true, force: true });
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, (err as Error).message);
    }
  }

  /** An update: which files and permissions differ from the installed version. */
  private changes(installed: InstalledItem, next: LibraryManifest): NonNullable<InstallPlan['changes']> {
    let before: LibraryManifest | undefined;
    try {
      before = LibraryManifest.parse(
        JSON.parse(readFileSync(join(this.root(), 'items', installed.id, 'manifest.json'), 'utf8')),
      );
    } catch {
      before = undefined;
    }
    const oldFiles = new Map((before?.files ?? []).map((f) => [f.path, f.sha256]));
    const files = (next.files ?? [])
      .filter((f) => oldFiles.get(f.path) !== f.sha256)
      .map((f) => (oldFiles.has(f.path) ? `changed ${f.path}` : `new ${f.path}`));
    for (const p of oldFiles.keys())
      if (!(next.files ?? []).some((f) => f.path === p)) files.push(`removed ${p}`);
    const permissions: string[] = [];
    const a = before?.permissions;
    const b = next.permissions;
    if (a && !a.network && b.network) permissions.push('now uses the internet');
    if (a && !a.shell && b.shell) permissions.push('now runs programs');
    for (const f of b.files) if (!a?.files.includes(f)) permissions.push(`now changes files in ${f}`);
    return { from: installed.version, files, permissions };
  }

  plan(planId: string): InstallPlan {
    const p = this.pending.get(planId);
    if (!p || p.expires < Date.now())
      throw new HttpError(410, 'That check expired — look at the item again.');
    return p.plan;
  }

  /** Attach an agent's code review to a plan (shown before the owner decides). */
  review(planId: string, text: string): void {
    const p = this.pending.get(planId);
    if (p) p.plan.review = text.slice(0, 8000);
  }

  private drop(planId: string) {
    const p = this.pending.get(planId);
    this.pending.delete(planId);
    if (p) rmSync(p.dir, { recursive: true, force: true });
  }

  // ── Installing ───────────────────────────────────────────────────────────

  /** The owner said yes to this exact plan. Updates keep the old version until the new one works. */
  async install(
    planId: string,
    settings: SettingsChoice = {},
    secrets: Record<string, string> = {},
  ): Promise<InstalledItem> {
    const pending = this.pending.get(planId);
    if (!pending || pending.expires < Date.now())
      throw new HttpError(410, 'That check expired — look at the item again.');
    const { plan, dir } = pending;
    const m = plan.manifest;
    const handler = this.handlers.get(m.kind);
    if (!handler) throw new HttpError(501, `“${m.kind}” items can't be installed in this version yet`);
    const required = m.options.filter(
      (o) =>
        o.required &&
        o.type !== 'secret' &&
        settings.options?.[o.key] === undefined &&
        o.default === undefined,
    );
    if (required.length) throw new HttpError(400, `fill in: ${required.map((o) => o.label).join(', ')}`);
    const missingSecrets = m.options.filter((o) => o.required && o.type === 'secret' && !secrets[o.key]);
    if (missingSecrets.length)
      throw new HttpError(400, `fill in: ${missingSecrets.map((o) => o.label).join(', ')}`);

    const home = join(this.root(), 'items', m.id);
    const target = join(home, m.version);
    const before = this.state.installed[m.id];
    mkdirSync(home, { recursive: true });
    removeTree(target);
    renameSync(join(dir, 'bundle'), target);
    const options: InstalledSettings['options'] = {};
    for (const o of m.options) {
      if (o.type === 'secret') continue;
      const v = settings.options?.[o.key] ?? o.default;
      if (v !== undefined) options[o.key] = v;
    }
    if (Object.keys(secrets).length) patchSecret(librarySecretId(m.id), secrets);
    const now = Date.now();
    let item: InstalledItem = {
      id: m.id,
      kind: m.kind,
      name: m.name,
      version: m.version,
      summary: m.summary,
      publisher: m.publisher.name,
      trust: plan.trust,
      license: m.license,
      status: 'installing',
      settings: {
        network: settings.network ?? m.permissions.network,
        options,
        ...(settings.agents ? { agents: settings.agents } : {}),
        ...(settings.departments ? { departments: settings.departments } : {}),
        ...(settings.brains ? { brains: settings.brains } : {}),
        ...(settings.access ? { access: settings.access } : {}),
      },
      made: before?.made ?? {},
      ...(before ? { previous: { version: before.version, at: now } } : {}),
      installedAt: before?.installedAt ?? now,
      updatedAt: now,
    };
    this.save(item, `${before ? 'Updating' : 'Installing'} ${m.name} ${m.version}…`);
    try {
      const spec = handler.spec.parse(m.spec);
      const { made, askAgain } = await handler.install(spec, {
        dir: target,
        state: this.state,
        manifest: m,
        item,
        secrets,
      });
      if (askAgain) {
        const { access: _dropped, ...kept } = item.settings;
        item = { ...item, settings: kept };
      }
      item = { ...item, status: 'ready', made: mergeMade(before?.made ?? {}, made) };
      this.save(item, `${before ? 'Updated' : 'Installed'} ${m.name} ${m.version}`);
      // The new version works: the old one can go.
      if (before && before.version !== m.version) removeTree(join(home, before.version));
      writeFileSync(join(home, 'manifest.json'), JSON.stringify(m, null, 1));
    } catch (err) {
      const message = err instanceof HttpError ? err.message : (err as Error).message;
      if (before) {
        // Keep what worked before.
        removeTree(target);
        this.save({ ...before, error: `The update to ${m.version} failed: ${message}`.slice(0, 300) });
      } else {
        this.save({ ...item, status: 'error', error: message.slice(0, 300) });
      }
      throw new HttpError(400, message);
    } finally {
      this.pending.delete(planId);
      rmSync(dir, { recursive: true, force: true });
    }
    return item;
  }

  async uninstall(id: string, opts: { deleteData?: boolean } = {}): Promise<{ kept: string[] }> {
    const item = this.state.installed[id];
    if (!item) throw new HttpError(404, `“${id}” isn't installed`);
    const handler = this.handlers.get(item.kind);
    const { kept } = handler
      ? await handler.uninstall(item, { state: this.state, ...(opts.deleteData ? { deleteData: true } : {}) })
      : { kept: [] };
    removeTree(join(this.root(), 'items', id));
    this.hub.publish(
      this.log.append({
        source: 'daemon',
        kind: 'world.changed',
        agentId: SYSTEM_AGENT_ID,
        text: `Removed ${item.name}`,
        data: { change: { op: 'library.remove', itemId: id } },
      }),
    );
    return { kept };
  }

  updateSettings(id: string, patch: UpdateInstalledSettings): InstalledItem {
    const item = this.state.installed[id];
    if (!item) throw new HttpError(404, `“${id}” isn't installed`);
    const settings: InstalledSettings = { ...item.settings };
    // null gives a list back to "everyone" / "all brains"; what isn't sent stays as it was.
    for (const key of ['agents', 'departments', 'brains', 'access'] as const) {
      if (patch[key] === null) delete settings[key];
    }
    if (patch.agents) settings.agents = patch.agents;
    if (patch.departments) settings.departments = patch.departments;
    if (patch.brains) settings.brains = patch.brains;
    if (patch.access) settings.access = patch.access;
    if (patch.network !== undefined) settings.network = patch.network;
    if (patch.options) settings.options = patch.options;
    const next: InstalledItem = { ...item, settings };
    this.save(next);
    return next;
  }

  /** One installed item, as the world has it. */
  installed(id: string): InstalledItem | undefined {
    return this.state.installed[id];
  }

  /** Switch an item off because something is wrong with it (it stays off until installed again). */
  fail(id: string, why: string): void {
    const item = this.state.installed[id];
    if (item) this.save({ ...item, status: 'error', error: why.slice(0, 300) }, why.slice(0, 300));
  }

  /** An installed, working item's checked files and manifest. */
  installedFiles(id: string): { dir: string; manifest: LibraryManifest } | undefined {
    const item = this.state.installed[id];
    if (item?.status !== 'ready') return undefined;
    const dir = join(this.root(), 'items', id, item.version);
    try {
      const manifest = LibraryManifest.parse(
        JSON.parse(readFileSync(join(this.root(), 'items', id, 'manifest.json'), 'utf8')),
      );
      return existsSync(dir) ? { dir, manifest } : undefined;
    } catch {
      return undefined;
    }
  }

  async health(id: string): Promise<{ ok: boolean; detail?: string }> {
    const item = this.state.installed[id];
    if (!item) throw new HttpError(404, `“${id}” isn't installed`);
    return (await this.handlers.get(item.kind)?.health?.(item)) ?? { ok: item.status === 'ready' };
  }

  /** Stop an item that runs only while used (it starts again when used). */
  async stop(id: string): Promise<void> {
    const item = this.state.installed[id];
    if (!item) throw new HttpError(404, `“${id}” isn't installed`);
    await this.handlers.get(item.kind)?.stop?.(item);
  }
}

/** Remove a folder, even when a package left parts of it read-only. */
export function removeTree(p: string): void {
  try {
    rmSync(p, { recursive: true, force: true });
  } catch {
    const writable = (q: string) => {
      try {
        if (lstatSync(q).isSymbolicLink() || !lstatSync(q).isDirectory()) return;
        chmodSync(q, 0o755);
        for (const name of readdirSync(q)) writable(join(q, name));
      } catch {
        // gone already
      }
    };
    writable(p);
    rmSync(p, { recursive: true, force: true });
  }
}

/** Where an installed item's keys are kept (the owner-only key store). */
export const librarySecretId = (id: string) =>
  `lib_${createHash('sha256').update(id).digest('hex').slice(0, 12)}`;

function pinnedText(m: LibraryManifest): string {
  const s = m.source;
  switch (s.type) {
    case 'inline':
      return `version ${m.version}, ${m.files?.length ?? 0} files checked by hash`;
    case 'git':
      return `version ${m.version} · ${s.url} at commit ${s.commit.slice(0, 12)}`;
    case 'npm':
      return `npm ${s.name}@${s.version} (${s.integrity.slice(0, 18)}…)`;
    case 'pypi':
      return `PyPI ${s.name}==${s.version}`;
    case 'oci':
      return `${s.image}@${s.digest.slice(0, 19)}…`;
    case 'mcpb':
      return `bundle ${s.url} (sha256 ${s.sha256.slice(0, 12)}…)`;
    case 'release':
      return `release download for your computer (sha256-checked)`;
  }
}

function mergeMade(a: Record<string, string[]>, b: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = [...new Set([...(out[k] ?? []), ...v])];
  return out;
}
