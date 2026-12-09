import { z } from 'zod';

/**
 * The Library: things the owner installs in one step — company templates ("a company in a
 * box": departments, roles, automations, memories), art packs, and (Install section) MCP tools,
 * Agent Skills, command-line programs and apps. Every item is described by one manifest,
 * pinned to an exact version, checked against its hashes and, when signed, its publisher's key.
 * Nothing installs without the owner seeing the plan first.
 */

export const LIBRARY_KINDS = ['template', 'pack', 'mcp', 'skill', 'cli', 'app'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const https = z
  .string()
  .url()
  .refine((u) => u.startsWith('https://'), 'https only');

/** Where an item's files come from — always pinned, so what was reviewed is what installs. */
export const LibrarySource = z.discriminatedUnion('type', [
  /** Files that travel with the manifest (templates, small packs). */
  z.object({ type: z.literal('inline') }),
  z.object({
    type: z.literal('git'),
    url: https,
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    /** A folder inside the repository. */
    path: z.string().max(300).optional(),
  }),
  z.object({
    type: z.literal('npm'),
    name: z.string().max(214),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[\w.]+)?$/),
    /** The registry's own integrity string (sha512-…). */
    integrity: z.string().startsWith('sha512-'),
  }),
  z.object({
    type: z.literal('pypi'),
    name: z.string().max(200),
    version: z.string().max(60),
    sha256,
  }),
  z.object({
    type: z.literal('oci'),
    image: z.string().max(300),
    digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  }),
  z.object({ type: z.literal('mcpb'), url: https, sha256 }),
  /** Release downloads (command-line programs), one per platform. */
  z.object({
    type: z.literal('release'),
    assets: z
      .array(
        z.object({
          platform: z.enum(['darwin', 'linux', 'win32']),
          arch: z.enum(['arm64', 'x64']),
          url: https,
          sha256,
        }),
      )
      .min(1),
  }),
]);
export type LibrarySource = z.infer<typeof LibrarySource>;

/** A setting the owner fills in when installing (folders, non-secret choices; secrets go to the key store). */
export const LibraryOption = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  label: z.string().max(80),
  type: z.enum(['string', 'number', 'boolean', 'folder', 'secret']),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  required: z.boolean().optional(),
  help: z.string().max(300).optional(),
});
export type LibraryOption = z.infer<typeof LibraryOption>;

export const LibraryManifest = z.object({
  schema: z.literal(1),
  /** Reverse-DNS-ish, e.g. "offivelle.agency-starter". */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}(\.[a-z0-9][a-z0-9-]{0,62}){0,4}$/),
  name: z.string().min(1).max(80),
  version: z.string().regex(/^\d+\.\d+\.\d+(-[\w.]+)?$/),
  kind: z.enum(LIBRARY_KINDS),
  summary: z.string().max(200),
  description: z.string().max(4000).optional(),
  /** Where it shows when browsing ("Files", "Web", "Writing", "Video & audio"…). */
  category: z.string().max(40).optional(),
  /** The publisher's own warning, shown before installing (power tools, site terms…). */
  caution: z.string().max(300).optional(),
  publisher: z.object({ name: z.string().max(80), url: z.string().url().optional() }),
  /** SPDX expression, e.g. "MIT", "Apache-2.0", "CC0-1.0". */
  license: z.string().max(80),
  homepage: z.string().url().optional(),
  source: LibrarySource,
  /** For inline and git sources: every file, with its hash (the bundle is checked against these). */
  files: z
    .array(z.object({ path: z.string().max(300), sha256, bytes: z.number().int().min(0) }))
    .max(500)
    .optional(),
  /** What it asks for (shown before installing). */
  permissions: z
    .object({
      network: z.boolean().default(false),
      /** Folders it wants to change (beyond its own). */
      files: z.array(z.string().max(300)).max(20).default([]),
      /** Runs commands / programs. */
      shell: z.boolean().default(false),
      /** Connected apps it works with (catalog ids). */
      connectors: z.array(z.string().max(40)).max(20).default([]),
    })
    .default({ network: false, files: [], shell: false, connectors: [] }),
  options: z.array(LibraryOption).max(30).default([]),
  /** What the kind's handler needs (checked by the handler's own schema). */
  spec: z.record(z.string(), z.unknown()).default({}),
  /** ed25519 over the canonical manifest without this field. */
  signature: z
    .object({
      alg: z.literal('ed25519'),
      /** The publisher's public key, base64 (raw 32 bytes). */
      key: z.string().max(100),
      value: z.string().max(200),
    })
    .optional(),
});
export type LibraryManifest = z.infer<typeof LibraryManifest>;

/** Who vouches for an item. */
export const TRUST = ['official', 'trusted', 'unsigned'] as const;
export type Trust = (typeof TRUST)[number];

/** The owner's settings for one installed item (the same shape for every kind). */
export const InstalledSettings = z.object({
  /** Absent = every agent / department. */
  agents: z.array(z.string()).optional(),
  departments: z.array(z.string()).optional(),
  brains: z.array(z.enum(['claude', 'codex', 'ollama'])).optional(),
  /** Per action: runs on its own, asks the owner, off. */
  access: z.record(z.string(), z.enum(['auto', 'ask', 'off'])).optional(),
  network: z.boolean().default(false),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type InstalledSettings = z.infer<typeof InstalledSettings>;

/**
 * The owner's choices sent with an install, or to change them later. No defaults here: what isn't
 * sent stays as it was (a default would quietly turn the internet off on every change).
 */
export const SettingsChoice = z.object({
  agents: z.array(z.string()).optional(),
  departments: z.array(z.string()).optional(),
  brains: z.array(z.enum(['claude', 'codex', 'ollama'])).optional(),
  access: z.record(z.string(), z.enum(['auto', 'ask', 'off'])).optional(),
  network: z.boolean().optional(),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export type SettingsChoice = z.infer<typeof SettingsChoice>;

/** PATCH /v1/library/:id/settings — `null` gives a list back to "everyone" / "all brains". */
export const UpdateInstalledSettings = SettingsChoice.extend({
  agents: z.array(z.string()).nullable().optional(),
  departments: z.array(z.string()).nullable().optional(),
  brains: z
    .array(z.enum(['claude', 'codex', 'ollama']))
    .nullable()
    .optional(),
  access: z
    .record(z.string(), z.enum(['auto', 'ask', 'off']))
    .nullable()
    .optional(),
});
export type UpdateInstalledSettings = z.infer<typeof UpdateInstalledSettings>;

/**
 * Built-in Library items were "myworld.…" before the rename and are "offivelle.…" now. Every id
 * read from a world (events, folders, approvals) goes through this, so items installed before
 * the rename are the same items as the catalog's.
 */
export function libraryId(id: string): string {
  return id.startsWith('myworld.') ? `offivelle.${id.slice(8)}` : id;
}

export const InstalledItem = z.object({
  id: z.string(),
  kind: z.enum(LIBRARY_KINDS),
  name: z.string(),
  version: z.string(),
  summary: z.string(),
  publisher: z.string(),
  trust: z.enum(TRUST),
  license: z.string(),
  status: z.enum(['installing', 'ready', 'error', 'stopped']),
  error: z.string().optional(),
  settings: InstalledSettings,
  /** What installing made (department ids, agent ids, automation ids, a connection id…), for uninstalling. */
  made: z.record(z.string(), z.array(z.string())).default({}),
  /** The version it replaced, kept until the new one works. */
  previous: z.object({ version: z.string(), at: z.number() }).optional(),
  installedAt: z.number(),
  updatedAt: z.number(),
});
export type InstalledItem = z.infer<typeof InstalledItem>;

/** What the owner sees before saying yes ("before you install"). */
export interface InstallPlan {
  /** Ties the owner's OK to exactly this checked bundle. */
  planId: string;
  manifest: LibraryManifest;
  trust: Trust;
  /** Why it's (not) verified, in plain words. */
  trustWhy: string;
  license: { spdx: string; osi: boolean };
  /** Exact version and commit/digest/hash, in plain words. */
  pinned: string;
  bytes: number;
  /** Things that run while installing (npm postinstall, setup.py…), found by looking. */
  installScripts: string[];
  /** What it may do: files, network, shell, connected apps. */
  access: string[];
  /** What installing will do, step by step (from the kind's handler). */
  steps: string[];
  /** Notes that need a careful look (unsigned, not open source, install scripts…). */
  warnings: string[];
  /**
   * The words agents will be told to follow, in full, for the owner to read before saying yes:
   * each hired person's standing instructions, a skill's SKILL.md, notes that join the memory.
   */
  read?: Array<{ title: string; text: string }>;
  /** An update: what changed since the installed version. */
  changes?: { from: string; files: string[]; permissions: string[] };
  /** An agent's code review, when one was asked for. */
  review?: string;
}

/** POST /v1/library/:id/open — an installed app, started, at its own address on this computer. */
export interface OpenedApp {
  url: string;
  name: string;
  /** Its page may reach the internet (the Mac app's window blocks other addresses when it may not). */
  internet: boolean;
}

/** POST /v1/library/inspect — check an item from the catalog, a manifest, or a git link. */
export const InspectLibrary = z.union([
  z.object({ catalogId: z.string().max(200) }),
  z.object({ manifest: z.unknown() }),
  z.object({
    git: https,
    ref: z.string().max(200).optional(),
    /** One skill in a repository that holds several (its folder name or its SKILL.md name). */
    skill: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]{0,99}$/i)
      .optional(),
  }),
  /** A team file the owner opened (an OpenMausBot package, BotMRR Markdown, or our own export): its name and text. */
  z.object({ team: z.object({ name: z.string().max(200), text: z.string().max(4_300_000) }) }),
]);
export type InspectLibrary = z.infer<typeof InspectLibrary>;

/** POST /v1/library/install — the owner's OK for a plan, with their settings. */
export const InstallLibrary = z.object({
  planId: z.string(),
  settings: SettingsChoice.optional(),
  /** Secret options (keys) for the key store — never kept in the world. */
  secrets: z.record(z.string(), z.string().max(4000)).optional(),
});
export type InstallLibrary = z.infer<typeof InstallLibrary>;

/**
 * Why a computer has no safety box for programs, said to its owner. The daemon picks the one that
 * is true for the computer; the app shows it in the owner's language (these are in the list of
 * texts to translate).
 */
export const NO_BOX = {
  windows: 'Windows has no safety box for programs yet.',
  blocked:
    'This computer’s settings stop the safety box for programs (bubblewrap) from starting. The Help page says how to allow it.',
  missing:
    'The safety box for programs (bubblewrap) is not installed on this computer. The Help page says how to add it.',
  none: 'This computer has no safety box for programs.',
} as const;
