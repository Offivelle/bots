# Library format

This page describes how a Library item is written: its `manifest.json`, the six kinds of item, how it is checked, and how to sign one. For what the Library looks like in the app, see [Library](library.html).

## Where items live

Every item is one folder with a `manifest.json` and, for some kinds, its files. The items that ship with the app are in `world/library/<name>/`. Examples are `skill-plain-words`, `mcp-time`, `cli-jq` and `app-excalidraw`. Items you install are kept under `library/` in the data folder.

The schemas are zod schemas:

- the manifest: `packages/protocol/src/library.ts` (`LibraryManifest`)
- each kind's `spec`: `apps/daemon/src/library/` (`mcp.ts`, `skill.ts`, `cli.ts`, `app.ts`, `template.ts`, `pack.ts`)
- signing: `apps/daemon/src/library/signing.ts`

## The manifest

| Field | What it is |
|---|---|
| `schema` | Always `1`. |
| `id` | Lower-case letters, digits and hyphens, in up to five parts separated by dots. For example `offivelle.mcp.time`. |
| `name`, `summary` | The name (up to 80 characters) and a one-line summary (up to 200). |
| `description`, `category`, `caution`, `homepage` | Optional. `caution` is the publisher's warning, shown before install. |
| `version` | `1.2.3`, with an optional `-suffix`. |
| `kind` | `template`, `pack`, `mcp`, `skill`, `cli` or `app`. |
| `publisher` | `name`, and optionally `url`. |
| `license` | An SPDX expression, such as `MIT` or `Apache-2.0`. |
| `source` | Where the files come from. See below. |
| `files` | Every file with its `path`, `sha256` and `bytes`. The bundle is checked against this list. |
| `permissions` | What the item asks for: `network`, `files` (folders it may change), `shell` and `connectors`. |
| `options` | Settings the owner fills in at install. Each has a `key`, a `label` and a `type`: `string`, `number`, `boolean`, `folder` or `secret`. Secrets go to the key store. |
| `spec` | What the kind's handler needs. |
| `signature` | `{ alg: "ed25519", key, value }`. |

## The six kinds

| `kind` | What the app calls it | `spec` holds |
|---|---|---|
| `mcp` | Tools | `runtime` (`node` or `python`), `command`, `package`, `args`, `env`, `folders`, `tools` (per tool: `readOnly`, `access`), `idleMinutes`. |
| `cli` | Programs | `runtime` (`node`, `python` or `binary`), `command`, `usage` (how an agent should call it), `args`, `folders`, `timeoutSeconds`, `readOnly`. |
| `skill` | Skills | `path`: the folder that holds `SKILL.md`. |
| `app` | Apps | `runs` (`native` or `container`), its details, `open`, `health`, `startSeconds`, `idleMinutes`, and an optional `mcp` gateway. |
| `template` | Company templates | `departments`, `hires`, `automations`, `memories`. |
| `pack` | Art packs | `looks` and `decor`. |

Details worth knowing:

- Tools and programs run in a safety box (macOS sandbox, bubblewrap on Linux). A tool's own `readOnly` and `access` labels are trusted only when the item is signed. A stranger's labels never loosen anything.
- A skill is a folder with a `SKILL.md`. The daemon reads its name and description from the file's header, and points out suspicious lines in it. Scripts inside a skill run only if an agent with the Full ability runs them, and each command still passes the safety check.
- A template creates departments and hires. Its automations are still approved one by one, with their scripts.
- Environment variable names that would change how programs are loaded or found are refused in `env`.

## Sources

`source.type` is one of:

| Type | Fields |
|---|---|
| `inline` | None. The files travel with the manifest. |
| `git` | `url` (https), `commit` (40 hex characters), optional `path`. |
| `npm` | `name`, `version`, `integrity` (`sha512-…`). |
| `pypi` | `name`, `version`, `sha256`. |
| `oci` | `image`, `digest` (`sha256:…`). |
| `mcpb` | `url` (https), `sha256`. |
| `release` | `assets`: a list of `platform` (`darwin`, `linux`, `win32`), `arch` (`arm64`, `x64`), `url` (https) and `sha256`. |

Everything is pinned: an exact version and a hash or commit. What was reviewed is what installs. Nothing installs before the owner sees the plan: what it is, the pinned version, what it may do, and the steps.

## A small example

This is `world/library/skill-plain-words/manifest.json`, from the repository. The `SKILL.md` file sits next to it.

```json
{
  "schema": 1,
  "id": "offivelle.skill-plain-words",
  "name": "Plain words",
  "version": "1.0.0",
  "kind": "skill",
  "summary": "Write or rewrite text so a person without special knowledge understands it the first time.",
  "category": "Writing",
  "publisher": { "name": "Offivelle", "url": "https://github.com/Offivelle/bots" },
  "license": "Apache-2.0",
  "source": { "type": "inline" },
  "files": [
    { "path": "SKILL.md", "sha256": "bc36a8482d289e0d5bc0a872f21e7fc0f5692813452834af279d0819b2689944", "bytes": 1545 }
  ],
  "permissions": { "network": false, "files": [], "shell": false, "connectors": [] },
  "options": [],
  "spec": { "path": "." },
  "signature": { "alg": "ed25519", "key": "…", "value": "…" }
}
```

The real file also has a `description`. The key and signature are shortened here.

## Trust and signing

An item has one of three trust levels:

- `official`: signed with Offivelle Bots' own key (it is in `OFFICIAL_KEYS` in `signing.ts`).
- `trusted`: signed with a key the owner chose to trust.
- `unsigned`: no signature. The plan warns about it.

A signature that does not match is an error, never "unsigned". It means the item changed after it was signed.

The signature is ed25519 over the manifest, written in a canonical form: sorted keys, no spaces, without the `signature` field. The manifest lists every file with its hash, so one signature covers the whole item.

Sign an item from the repository:

```sh
pnpm offivelle library keygen
pnpm offivelle library sign world/library/skill-plain-words
```

- `keygen` makes your key in `runtime/publisher.key` (mode 0600) in the data folder, and prints the public key. It refuses if a key exists. Back it up: it never leaves your computer.
- `sign <folder>` replaces `files` with the hash of every file in the folder (except `manifest.json` and `.DS_Store`), checks the result against the schema, signs it and writes `manifest.json` again.

Someone who installs your item can trust your key:

```sh
pnpm offivelle library trust <publicKey> "Your name"
```

Trusted keys are kept in `runtime/library-trusted.json`.
