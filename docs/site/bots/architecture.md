# Architecture

This page shows how the parts of Offivelle Bots fit together: the daemon, the web app, the desktop app, the shared packages and the website. It ends with one request followed from start to end.

## The big picture

Offivelle Bots is a pnpm monorepo. One program, the **daemon**, is the center. It keeps the company's record and starts the AI programs. A browser page, the **web app**, shows that record as a 3D office and panels. The **desktop app** is Electron around both.

| Folder | What it is |
|---|---|
| `apps/daemon` | Fastify server. Event log, hub, runner, office tools, connectors, Library, setup. |
| `apps/web` | React app: the 3D office (React Three Fiber) and the HUD (panels). |
| `apps/desktop` | Electron app. Starts one daemon per world, serves the page to a window. |
| `apps/cli` | The `offivelle` command-line tool. See [The command line](cli.html). |
| `apps/site` | The static website and these docs. |
| `apps/usage` | A Cloudflare Worker that receives usage counts and reports, only after an owner says yes. |
| `packages/protocol` | zod schemas and types shared by all: events, world state, tasks, Library manifests. |
| `packages/runtime` | Paths, ports, environment variables, tokens, the world id. |
| `packages/world-core` | The reducer, and the readers that turn Claude and Codex output into events. |

Also in the repository: `world/` (the built-in Library items, the catalog and the seed), `assets-src/` (the floor plan and art sources), `computer/` (the files a bot's own computer is built from) and `e2e/` (click-through tests).

## The daemon

`apps/daemon/src/index.ts` starts everything. It listens on `127.0.0.1` only. These are the parts that matter most.

### Event log

`event-log.ts` is an append-only SQLite log (`world.db`, WAL mode). The daemon is the only writer. Each event gets the next number, `seq`. The current world state is folded from the log, and a snapshot is saved every 1000 events. Because the log keeps every event, the web app can replay history.

### Hub

`hub.ts` sends new events to every connected browser, in batches (at most every 50 ms). In-process listeners, such as the vault scribe that writes the company's notes, get every event too.

### Runner

`runner.ts` (`AgentRunner`) runs the bots. For each turn it starts the official CLI as a child process:

- **Claude Code:** `claude -p --output-format stream-json` with the agent's persona, an MCP config and a per-run settings file. `OFFIVELLE_CLAUDE_BIN` can name another program.
- **Codex:** `codex exec --json`. It runs inside Codex's own sandbox.
- **Local models:** through Codex's Ollama provider.

The runner gives each run its own short-lived token (`mcp.ts`, `RunTokens`). The environment passed to the CLI is cleaned (`cleanClaudeEnv` in `packages/runtime`): no API keys, so the owner's own login is used. The app never reads the CLIs' login files.

### Office tools (MCP)

`POST /mcp` is an MCP endpoint (`mcp.ts`). The tools are defined in `office.ts`: `team`, `my_tasks`, `assign_task`, `report_progress`, `complete_task`, `ask_owner`, `hire`, `recall`, `remember`, `read_note`, `configure_agent`, `test_automation`, `propose_automation`, the `map_*` tools and more. Connected apps and Library tools are offered here too. The run token says which agent is calling, so every call is checked and logged.

### Policy

`policy.ts` classifies a command as `read`, `routine`, `external` or `forbidden`. Anything that leaves the agent's folder or the computer waits for the owner at the Front Desk. See [Risky actions](risky-actions.html).

### Connectors, Library, automations, setup

- `connectors/`: email, calendar, Telegram, Composio and any MCP server. Keys stay in an owner-only store.
- `library/`: items you install, with signatures and a safety box. See [Library format](library-format.html).
- `automations/`: scripts that repeat work with no AI. See [Automations helper](automations-helper.html).
- `setup.ts`: installs and signs in the CLIs, and downloads local models.
- `computer/`: a bot's own computer, started in a container.
- `server.ts`: the HTTP routes (`/v1/...`) and the WebSocket `/v1/ws`.

## The web app

`apps/web` is a React app built with Vite.

- `net/connection.ts` opens one WebSocket to `/v1/ws`. It swaps a sign-in link for a cookie, then sends `subscribe` with the last `seq` it has. It reconnects by itself and asks only for what it missed.
- `state/worldStore.ts` is a zustand store. It holds the world state and the recent feed. It runs the same reducer as the daemon, from `packages/world-core`, so live view and replay agree.
- `world/` is the 3D office: the building, the people, the camera and the director that sends activity to rooms.
- `hud/` is every panel: chat, tasks, approvals, settings, Library and the rest.
- `i18n/` holds the translations. See [Contributing](contributing.html).

## The desktop app

`apps/desktop` is Electron.

- `main.ts` starts each world's daemon as an Electron `utilityProcess` running the bundled `daemon.mjs`. It sets `OFFIVELLE_HOME`, `OFFIVELLE_DAEMON_PORT`, `OFFIVELLE_WEB_PORT` and `OFFIVELLE_SERVE_WEB=1` for it.
- `worlds.ts` keeps the list of companies and projects. Every project is a complete world with its own data folder, ports and daemon. `world-daemons.ts` runs and watches them, side by side. Busy ports make it take the next free pair.
- `preload.ts` exposes `window.offivelle`: a small bridge with the few things the page may ask of the app, such as opening a link, reading a dropped file's path or opening an installed app. The page talks to its daemon directly.
- It signs its own window in with a cookie, so no token is in a URL.

## One request, start to end

The owner types a message to the CEO.

1. The web app sends the message to the daemon (`/v1/...`) with the sign-in cookie.
2. The daemon appends a `message` event to the log. The hub publishes it.
3. The runner starts a turn for the CEO. It issues a run token and starts `claude` (or `codex`) with the persona and the MCP address.
4. The CLI writes its output as a stream. `world-core` readers turn it into events: text being written, tool calls, results.
5. The daemon appends each event and the hub sends it to the browser. Partial text is sent as `writing` messages and not stored. The finished reply is stored as a `message` event.
6. If the CEO calls `hire`, the call reaches `/mcp` with the run token. The daemon creates an approval. The owner decides in the app.
7. The web app's reducer folds each event into state. The panels and the office update.

## Where to go next

- [Run the daemon](run-the-daemon.html)
- [Environment variables](environment-variables.html)
- [Build from source](build-from-source.html)
