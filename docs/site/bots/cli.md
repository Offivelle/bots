# The command line

This page describes the `offivelle` command-line tool in `apps/cli`. It is a developer tool that runs from the source repository. It talks to a running daemon, or reads your data folder directly.

> **Note:** Do not confuse it with the `offivelle` command that the Mac install script adds to your Terminal. That one only knows `open`, `update` and `uninstall`, and it controls the installed app.

## Run it

From the repository, after `pnpm install`:

```sh
pnpm offivelle <command>
```

`pnpm offivelle` with no command prints the list. Some commands also have their own scripts: `pnpm setup-builder`, `pnpm remote` and `pnpm phone`.

## Several companies and projects

Each project of each company (in the Mac app) is a world of its own, with its own data folder and ports. Without options the tool works with the first world:

- the data folder is `OFFIVELLE_HOME`, or `~/.offivelle` when it is not set
- the daemon is at `127.0.0.1` on `OFFIVELLE_DAEMON_PORT`, or 7430
- the admin token is read from `runtime/tokens.json` in that folder

`projects` lists your companies and their projects, and `--company` and `--project` make any command work on one of them (by name, in any case, or by the project's id):

```sh
pnpm offivelle projects
```

```sh
pnpm offivelle --company "Test Bakery" --project Website doctor
```

When a name fits more than one project, the tool says which ones and asks for the other option too.

## Commands

| Command | What it does |
|---|---|
| `doctor` | Checks Node (24 or newer), the `claude` and `codex` programs, the daemon, the vault, the building art, the web build, Blender, the Builder hooks and the backups. |
| `open` | Opens the world in your browser, signed in. Uses the Mac `open` program. |
| `url` | Prints the sign-in link. On a server it also prints one link for each name in `OFFIVELLE_ALLOWED_HOSTS`. |
| `phone` | Prints a QR code and links that sign in one phone. Needs phone mode (`pnpm start:phone`). |
| `backup` | Asks the running daemon to back up the world now. |
| `export [file] [--with-keys] [--with-history]` | Writes the whole world to one file, encrypted with a password you type. Without a file name it writes `~/.offivelle/exports/offivelle-<date>.mwx`. `--with-keys` adds connector keys. The file never holds the admin tokens or your Claude and Codex sign-ins. |
| `import <file> [--force]` | Brings a world in from an export. Stop the daemon first. It keeps what was there before and prints where. |
| `invite <name> [viewer\|member\|manager\|admin] [department ids…]` | Makes an invitation and prints a link that works once, for 7 days. Needs the daemon running. |
| `library keygen` | Makes your publisher key. See [Library format](library-format.html). |
| `library sign <folder>` | Hashes every file in the folder and signs its `manifest.json`. |
| `library trust <publicKey> [name]` | Trusts a publisher's key for Library items. |
| `remote [agent]` | Starts an agent (default `ceo`) as a Claude Code Remote Control session, so you can talk to it from the Claude app. |
| `setup-builder [--remove]` | Writes observe-only hooks into this repository's `.claude/settings.local.json`, so the Claude Code session that works on this repository shows up in the world as the Builder. |

## Passwords

`export` and `import` ask for a password without showing it. In a script, set `OFFIVELLE_EXPORT_PASSWORD` instead. Without a terminal and without that variable, they stop with an error.

## Notes

- `export` uses the daemon's own backup when the daemon runs, so it can stay running. If the daemon stopped without closing cleanly, `export` asks you to start it once first.
- `import` refuses to run while the daemon answers.
- The vault folder is read from `OFFIVELLE_VAULT`, or the folder the daemon remembered.
- The tool reaches the daemon with `Authorization: Bearer <admin token>`. See [Run the daemon](run-the-daemon.html).
