# Run the daemon

This page shows how to run the Offivelle Bots daemon on its own, from source: its ports, its sign-in tokens, the web page it can serve, and phone and server mode. The daemon is the program that keeps the company's record and starts the bots. See [Architecture](architecture.html).

## Start it

From a clone of the repository (see [Build from source](build-from-source.html)):

```sh
pnpm start
```

This builds the web app and starts the daemon with the world page served. To run the daemon without building the page, or to watch the daemon's files and restart on change:

```sh
pnpm daemon
```

Run only one daemon for one data folder. The daemon writes `runtime/daemon.json` in its data folder. A second daemon on the same folder stops at once with exit code 78 and the line "another copy of Offivelle Bots is already running this company". Other exit codes it uses on purpose:

| Code | Meaning |
|---|---|
| 76 | A port is already used by another program. |
| 77 | The data file (`world.db`) cannot be opened. |
| 78 | Another daemon already runs this company. |
| 79 | It asks to be started again (after the owner went back to a backup). |

The desktop app reads these codes. Started by hand, you see the line it prints.

## Ports

| Port | Used for |
|---|---|
| 7430 | The daemon: the API under `/v1`, the WebSocket `/v1/ws` and the MCP endpoint `/mcp`. |
| 7431 | The world page, only when the daemon serves it (see below). |

Change them with `OFFIVELLE_DAEMON_PORT` and `OFFIVELLE_WEB_PORT`. This is how you run a second, throwaway world next to your real one. Give the second one its own `OFFIVELLE_HOME` too.

The daemon listens on `127.0.0.1`. It also checks the `Host` and `Origin` of every request and refuses other names ("forbidden host"). The names it accepts are `127.0.0.1`, `localhost` and `[::1]` on its own two ports, plus the ones you add (see phone mode and server mode below).

## Data and the data folder

Everything the daemon keeps is under one folder: `~/.offivelle`, or the folder in `OFFIVELLE_HOME`. The main parts:

- `world.db`: the event log
- `runtime/`: tokens, the claim file, keys
- `backups/`: a daily backup of the world (the newest 14 are kept)

The company's notes (the vault) live in a separate folder. It is `~/Documents/Offivelle Vault` when run from source, or the folder in `OFFIVELLE_VAULT`.

## Tokens and signing in

On first start the daemon creates `runtime/tokens.json` (mode 0600) with two tokens:

- **admin:** full control. A browser swaps it once for an HttpOnly cookie.
- **ingest:** can only append observe-only hook events from a watched Claude Code session.

If the file cannot be read, the daemon sets it aside as `tokens.json.broken-<time>` and makes new ones.

When started from source, the daemon prints a sign-in link:

```
[daemon] open the world: http://localhost:7431/?token=<admin token>
```

Open it once. The page swaps the token for a cookie and removes it from the address bar. Keep the link private. You can print it again, or open it for you:

```sh
pnpm offivelle url
pnpm offivelle open
```

The admin token also works as `Authorization: Bearer <token>`. That is how the command-line tool talks to the daemon.

> **Tip:** Never paste the link or the token into an issue or a chat.

## Serving the web page

With `OFFIVELLE_SERVE_WEB=1` the daemon also serves the built web app (`apps/web/dist`) on the web port. `pnpm start` sets it for you. If the build is missing, the daemon stops and tells you to run `pnpm --filter @offivelle/web build`. Without this variable the daemon has no page of its own.

## Phone mode and your home network

`OFFIVELLE_LAN=1` makes the web page listen on every address, not only on this computer. The API port stays on `127.0.0.1`, and the page's port hands requests to the daemon. The daemon adds this computer's home-network and Tailscale addresses to the names it accepts.

```sh
pnpm start:phone
```

Then, in a second terminal:

```sh
pnpm phone
```

This prints a QR code and links. Each one signs in one phone, once, within 10 minutes. The phone then shows in Settings → Phone, where you can sign it out. Without `OFFIVELLE_LAN`, the Wi-Fi switch in Settings → Phone opens (and closes) the same page on this computer's home-network addresses. See [Phone](phone.html).

## Your own server (24/7)

The repository has a `Dockerfile` and a `compose.yaml` for a Linux server. They run the daemon with `OFFIVELLE_SERVE_WEB=1`, as a normal user, with Claude Code and Codex installed. You sign in to them inside the container with your own account. The container uses the host network, so the daemon stays on `127.0.0.1`. You reach it privately, for example with `tailscale serve`.

On a server, set `OFFIVELLE_ALLOWED_HOSTS` to the name you reach it by (comma-separated). The daemon then also accepts that name as `Host` and `Origin`. Tokens are still required.

```sh
docker compose up -d --build
docker compose exec offivelle ./node_modules/.bin/tsx apps/cli/src/index.ts url
```

The second command prints the sign-in link, and one more for each name in `OFFIVELLE_ALLOWED_HOSTS`.

What is supported:

- Moving a world from a Mac with `pnpm offivelle export` and `pnpm offivelle import`. See [The command line](cli.html).
- Automations and Library programs need bubblewrap. Docker's default security profile blocks it, so they stay off until you allow it in `compose.yaml` (the `seccomp=unconfined` line is there, commented out).
- Local models: run Ollama on the server and set `OFFIVELLE_OLLAMA_URL`.

What to know:

- `docs/cloud.md` in the repository is the step-by-step guide. It was last tested on 2026-10-06, before the ports moved to 7430 and 7431 (its commands now name the new ones).
- Your Claude and ChatGPT plans are for your own use. Do not share one server's world between different people.

## Check that it runs

```sh
pnpm offivelle doctor
```

It checks Node, Claude, Codex, the daemon, the vault, the web build and the backups. The daemon's own health address is `GET /v1/health`. It answers without a sign-in, but only to an allowed `Host`.
