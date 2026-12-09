# Contributing to Offivelle Bots

Thank you for wanting to help. This page says how to report something, how to run the code, and
what a change needs before it can be merged.

## Reporting a bug or sending an idea

- **From the app:** Help → "Report a problem" or "Send an idea". The app shows exactly what it
  would send before you send it.
- **Here:** open an issue and pick "Bug report" or "Idea". For a bug, say what you did, what you
  expected and what happened instead. A screenshot helps more than anything.
- **A security problem:** please do not open a public issue. See [SECURITY.md](SECURITY.md).

Never paste keys, passwords or sign-in links into an issue.

## Running the code

You need macOS or Linux (running from the source on Windows is still being tested), Node 24.11
or newer, and pnpm 9.

```bash
pnpm install
pnpm dev        # the daemon and the web app side by side, reloading as you edit
```

To use real agents you also need Claude Code (`claude`) or Codex (`codex`) signed in to your own
plan. The tests do not need them: they use stand-ins.

## Before you open a pull request

Run both and make sure they pass:

```bash
pnpm check      # types, lint and unit tests
pnpm e2e        # builds the web app and clicks through it in Chrome
```

Then, in the pull request, say what changed for the person using the app and how you checked it.

## What we look for

- **A test with every fix.** A bug gets a test that fails without the fix.
- **Plain words on screen.** People who do not read code use this app. No raw error text, file
  paths or developer terms in what the app shows. New texts go through `t('…')` (run `pnpm i18n`
  afterwards) so they can be translated.
- **Nothing leaves the computer by itself.** Anything that sends, pays, publishes or deletes
  waits for the owner's OK. New outside connections need a line in [docs/privacy.md](docs/privacy.md).
- **The app never touches sign-ins.** It starts the official `claude` and `codex` programs and
  never reads, stores or forwards their login files or tokens. Changes that do will not be merged.
- **Tools from outside run in a box.** Programs and tools from the Library run inside the safety
  box (macOS sandbox, bubblewrap on Linux) or not at all.
- **Small changes.** One subject per pull request. Internal names (`@offivelle/*`, `OFFIVELLE_*`,
  `~/.offivelle`) stay as they are.

## Where things are

| Folder | What it is |
| --- | --- |
| `apps/daemon` | The local server: starts agents, keeps the company's record, checks every action |
| `apps/web` | The app's screen: the 3D office, the Chat view, every panel |
| `apps/desktop` | The desktop app (Electron) around the two above |
| `apps/site` | The website |
| `apps/usage` | The small service that receives reports people choose to send |
| `packages/*` | Shared pieces: message formats, paths and ports, how agent output is read |
| `world/library` | The built-in Library items (tools, programs, skills) |
| `e2e` | Click-through tests and the tools that drive the real app |

## Rebuilding the 3D world (optional)

The built world is committed; rebuild it only after changing the floor plan or the art. It needs
[Blender 5.2+](https://www.blender.org) (set `BLENDER=/path/to/blender` if it isn't in `/Applications`).

```bash
pnpm assets:fetch        # download CC0/MIT art into assets-src/cache (pinned by checksum)
pnpm world:build         # Blender → shell, furniture, people → compressed glTF in apps/web/public/assets
pnpm avatars:build       # just the people (Rocketbox avatars + portraits)
```

## Licence

Offivelle Bots is open source under [Apache-2.0](LICENSE). By sending a pull request you agree
that your contribution is under the same licence.
