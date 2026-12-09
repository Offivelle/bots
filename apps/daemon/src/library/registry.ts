import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryManifest, LibraryOption } from '@offivelle/protocol';
import { paths } from '@offivelle/runtime';
import { HttpError } from '../company.ts';

/**
 * A daily copy of the official MCP Registry (registry.modelcontextprotocol.io; its data is CC0).
 * Its docs ask apps not to call it live, so Offivelle Bots keeps its own copy — only servers that run
 * on this computer from npm or PyPI — and searches that. The copy is made the first time the
 * owner searches, then refreshed (only what changed) at most once a day.
 * Everything found here is unverified: the registry checks namespaces, not code. Installing
 * goes through the same check, plan and approval as any link, and every action asks first.
 */

const API = 'https://registry.modelcontextprotocol.io/v0.1/servers';
const DAY = 24 * 60 * 60_000;
const MAX_PAGES = 2000;

export interface RegistryPackage {
  registryType: 'npm' | 'pypi';
  identifier: string;
  version: string;
  runtimeHint?: string;
  environmentVariables?: Array<{
    name: string;
    description?: string;
    isRequired?: boolean;
    isSecret?: boolean;
    default?: string;
  }>;
  packageArguments?: Array<{
    type?: 'positional' | 'named';
    name?: string;
    value?: string;
    default?: string;
    valueHint?: string;
    description?: string;
    isRequired?: boolean;
  }>;
}

export interface RegistryEntry {
  name: string;
  title?: string;
  description: string;
  version: string;
  repository?: string;
  websiteUrl?: string;
  packages: RegistryPackage[];
  updatedAt: string;
}

interface Copy {
  /** When the last full or incremental pass finished. */
  syncedAt: number;
  /** The newest updatedAt seen (for "what changed since"). */
  since?: string;
  /** A first copy still being made: where to continue. */
  cursor?: string;
  complete: boolean;
  servers: Record<string, RegistryEntry>;
}

interface RawServer {
  server?: {
    name?: string;
    title?: string;
    description?: string;
    version?: string;
    repository?: { url?: string };
    websiteUrl?: string;
    packages?: Array<Record<string, unknown>>;
  };
  _meta?: Record<string, { status?: string; updatedAt?: string; isLatest?: boolean } | undefined>;
}

/** Only what runs here: npm or PyPI packages that talk over stdio. */
function compact(raw: RawServer): { name: string; entry: RegistryEntry | null; updatedAt?: string } | null {
  const s = raw.server;
  if (!s?.name || !s.version) return null;
  const meta = raw._meta?.['io.modelcontextprotocol.registry/official'];
  if (meta?.isLatest === false) return null;
  const updatedAt = meta?.updatedAt;
  if (meta?.status && meta.status !== 'active')
    return { name: s.name, entry: null, ...(updatedAt ? { updatedAt } : {}) };
  const packages = (s.packages ?? []).flatMap((p): RegistryPackage[] => {
    const type = p.registryType;
    const transport = (p.transport as { type?: string } | undefined)?.type ?? 'stdio';
    if ((type !== 'npm' && type !== 'pypi') || transport !== 'stdio') return [];
    if (typeof p.identifier !== 'string' || typeof p.version !== 'string') return [];
    return [
      {
        registryType: type,
        identifier: p.identifier,
        version: p.version,
        ...(typeof p.runtimeHint === 'string' ? { runtimeHint: p.runtimeHint } : {}),
        ...(Array.isArray(p.environmentVariables)
          ? { environmentVariables: p.environmentVariables as RegistryPackage['environmentVariables'] }
          : {}),
        ...(Array.isArray(p.packageArguments)
          ? { packageArguments: p.packageArguments as RegistryPackage['packageArguments'] }
          : {}),
      },
    ];
  });
  if (!packages.length) return { name: s.name, entry: null, ...(updatedAt ? { updatedAt } : {}) };
  return {
    name: s.name,
    ...(updatedAt ? { updatedAt } : {}),
    entry: {
      name: s.name,
      ...(s.title ? { title: s.title.slice(0, 100) } : {}),
      description: (s.description ?? '').slice(0, 300),
      version: s.version,
      ...(s.repository?.url ? { repository: s.repository.url } : {}),
      ...(s.websiteUrl ? { websiteUrl: s.websiteUrl } : {}),
      packages,
      updatedAt: updatedAt ?? '',
    },
  };
}

export class McpRegistry {
  private copy?: Copy;
  private syncing?: Promise<void>;

  constructor(private readonly get: typeof fetch = fetch) {}

  private file = () => join(paths().home, 'library', 'registry.json');

  private load(): Copy {
    if (this.copy) return this.copy;
    try {
      this.copy = JSON.parse(readFileSync(this.file(), 'utf8')) as Copy;
    } catch {
      this.copy = { syncedAt: 0, complete: false, servers: {} };
    }
    return this.copy;
  }

  private save(copy: Copy) {
    mkdirSync(join(paths().home, 'library'), { recursive: true });
    const tmp = `${this.file()}.tmp`;
    writeFileSync(tmp, JSON.stringify(copy));
    renameSync(tmp, this.file());
  }

  /** Bring the copy up to date (in the background; one pass at a time). */
  refresh(): Promise<void> {
    this.syncing ??= this.pass().finally(() => {
      this.syncing = undefined;
    });
    return this.syncing;
  }

  private async pass(): Promise<void> {
    const copy = this.load();
    const incremental = copy.complete && copy.since;
    let cursor = incremental ? undefined : copy.cursor;
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(API);
      url.searchParams.set('limit', '100');
      url.searchParams.set('version', 'latest');
      if (incremental) url.searchParams.set('updated_since', copy.since as string);
      if (cursor) url.searchParams.set('cursor', cursor);
      const res = await this.get(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`the MCP Registry said ${res.status}`);
      const body = (await res.json()) as { servers?: RawServer[]; metadata?: { nextCursor?: string } };
      for (const raw of body.servers ?? []) {
        const c = compact(raw);
        if (!c) continue;
        if (c.entry) copy.servers[c.name] = c.entry;
        else delete copy.servers[c.name];
        if (c.updatedAt && (!copy.since || c.updatedAt > copy.since)) copy.since = c.updatedAt;
      }
      cursor = body.metadata?.nextCursor;
      if (!incremental) copy.cursor = cursor;
      if (page % 10 === 9) this.save(copy); // a restart continues from here
      if (!cursor) break;
    }
    copy.complete = true;
    delete copy.cursor;
    copy.syncedAt = Date.now();
    this.save(copy);
  }

  /** Search the copy (and start refreshing it when it is older than a day). */
  search(q: string, limit = 30): { results: RegistryEntry[]; syncedAt?: number; syncing: boolean } {
    const copy = this.load();
    if (Date.now() - copy.syncedAt > DAY) void this.refresh().catch(() => undefined);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: Array<{ e: RegistryEntry; score: number }> = [];
    for (const e of Object.values(copy.servers)) {
      const name = e.name.toLowerCase();
      const title = (e.title ?? '').toLowerCase();
      const ids = e.packages.map((p) => p.identifier.toLowerCase()).join(' ');
      const text = e.description.toLowerCase();
      const tokens = new Set(`${name} ${ids} ${title}`.split(/[^a-z0-9]+/));
      let score = 0;
      for (const w of words) {
        // A whole word ("time") counts more than part of one ("runtime").
        if (tokens.has(w)) score += 5;
        else if (name.includes(w) || ids.includes(w)) score += 3;
        else if (title.includes(w)) score += 2;
        else if (text.includes(w)) score += 1;
        else {
          score = -1;
          break;
        }
      }
      if (score > 0 || (score === 0 && !words.length)) scored.push({ e, score });
    }
    scored.sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name));
    return {
      results: scored.slice(0, limit).map((s) => s.e),
      ...(copy.syncedAt ? { syncedAt: copy.syncedAt } : {}),
      syncing: !!this.syncing,
    };
  }

  entry(name: string): RegistryEntry | undefined {
    return this.load().servers[name];
  }

  /**
   * A Library manifest for one registry server (unverified). Looks up the exact package's
   * fingerprint (npm integrity, or the PyPI wheel's sha256) so what is checked is what installs.
   */
  async manifest(name: string): Promise<LibraryManifest> {
    const e = this.entry(name);
    if (!e) throw new HttpError(404, `“${name}” isn't in the registry copy`);
    const pkg = e.packages.find((p) => p.registryType === 'npm') ?? e.packages[0];
    if (!pkg) throw new HttpError(422, `${name} doesn't run on this computer`);
    const options: LibraryOption[] = [];
    const env: Record<string, string> = {};
    let network = false;
    for (const v of pkg.environmentVariables ?? []) {
      if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(v.name)) continue;
      const key = optionKey(v.name, options);
      const secret = !!v.isSecret || /KEY|TOKEN|SECRET|PASSWORD/.test(v.name);
      if (secret || /URL|HOST|ENDPOINT/.test(v.name)) network = true;
      options.push({
        key,
        label: v.name.slice(0, 80),
        type: secret ? 'secret' : 'string',
        ...(v.default && !secret ? { default: v.default.slice(0, 300) } : {}),
        ...(v.isRequired ? { required: true } : {}),
        ...(v.description ? { help: v.description.slice(0, 300) } : {}),
      });
      env[v.name] = secret ? `\${secret.${key}}` : `\${option.${key}}`;
    }
    const args: string[] = [];
    for (const a of pkg.packageArguments ?? []) {
      const fixed = a.value ?? a.default;
      let value: string | undefined = fixed;
      if (value === undefined) {
        const key = optionKey(a.name ?? a.valueHint ?? 'arg', options);
        options.push({
          key,
          label: (a.name ?? a.valueHint ?? 'Argument').slice(0, 80),
          type: 'string',
          ...(a.isRequired ? { required: true } : {}),
          ...(a.description ? { help: a.description.slice(0, 300) } : {}),
        });
        value = `\${option.${key}}`;
      }
      if (a.type === 'named' && a.name) args.push(`${a.name}=${value}`);
      else args.push(value);
    }
    const base = {
      schema: 1 as const,
      id: registryId(name),
      name: (e.title ?? name.split('/').pop() ?? name).slice(0, 80),
      version: /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(pkg.version) ? pkg.version : '0.0.0',
      kind: 'mcp' as const,
      summary: e.description.slice(0, 200) || `${name} from the MCP Registry`,
      category: 'From the MCP Registry',
      caution:
        'Unverified: from the public MCP Registry, which checks who published it but not the code. Every action asks you first.',
      publisher: { name: name.split('/')[0] ?? name },
      ...(e.repository?.startsWith('https://') ? { homepage: e.repository } : {}),
      permissions: { network, files: [], shell: false, connectors: [] },
      options: options.slice(0, 30),
    };
    if (pkg.registryType === 'npm') {
      const meta = await this.json<{
        version?: string;
        license?: string;
        bin?: string | Record<string, string>;
        dist?: { integrity?: string };
      }>(
        `https://registry.npmjs.org/${pkg.identifier.replace('/', '%2f')}/${encodeURIComponent(pkg.version)}`,
      );
      const integrity = meta.dist?.integrity;
      if (!integrity?.startsWith('sha512-'))
        throw new HttpError(422, `${pkg.identifier} has no sha512 fingerprint on npm`);
      const bin = meta.bin;
      const command =
        typeof bin === 'string'
          ? (pkg.identifier.split('/').pop() ?? pkg.identifier)
          : Object.keys(bin ?? {})[0];
      if (!command) throw new HttpError(422, `${pkg.identifier} has no command to run`);
      return {
        ...base,
        license: (meta.license ?? 'unknown').slice(0, 80),
        source: { type: 'npm', name: pkg.identifier, version: pkg.version, integrity },
        spec: {
          runtime: 'node',
          command: command.replace(/[^A-Za-z0-9._-]/g, '-'),
          package: { name: pkg.identifier, version: pkg.version },
          args,
          env,
        },
      };
    }
    const meta = await this.json<{
      info?: { license_expression?: string; license?: string };
      urls?: Array<{ filename: string; packagetype: string; digests: { sha256: string } }>;
    }>(`https://pypi.org/pypi/${encodeURIComponent(pkg.identifier)}/${encodeURIComponent(pkg.version)}/json`);
    const wheel =
      meta.urls?.find((u) => u.packagetype === 'bdist_wheel' && u.filename.includes('-none-any')) ??
      meta.urls?.find((u) => u.packagetype === 'bdist_wheel');
    if (!wheel)
      throw new HttpError(
        422,
        `${pkg.identifier} has no ready-made (wheel) download, and Offivelle Bots doesn't build code`,
      );
    return {
      ...base,
      license: (meta.info?.license_expression || meta.info?.license || 'unknown').slice(0, 80),
      source: { type: 'pypi', name: pkg.identifier, version: pkg.version, sha256: wheel.digests.sha256 },
      spec: {
        runtime: 'python',
        command: pkg.identifier.replace(/[^A-Za-z0-9._-]/g, '-'),
        package: { name: pkg.identifier, version: pkg.version },
        args,
        env,
      },
    };
  }

  private async json<T>(url: string): Promise<T> {
    const res = await this.get(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new HttpError(502, `${new URL(url).host} said ${res.status}`);
    return (await res.json()) as T;
  }
}

function optionKey(raw: string, taken: LibraryOption[]): string {
  let key =
    raw
      .toLowerCase()
      .replace(/^-+/, '')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^[^a-z]+/, '')
      .slice(0, 36) || 'value';
  for (let n = 2; taken.some((o) => o.key === key); n++) key = `${key.slice(0, 36)}_${n}`;
  return key;
}

/** A Library id for a registry name ("io.github.user/server" → "registry.io-github-user.server"). */
export function registryId(name: string): string {
  const [ns = 'x', ...rest] = name.toLowerCase().split('/');
  const seg = (s: string) =>
    s
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'x';
  return ['registry', seg(ns), seg(rest.join('-') || 'server')].join('.');
}
