# Environment variables

This page lists the `OFFIVELLE_*` environment variables the code reads. An environment variable is a setting you put before a command (`OFFIVELLE_HOME=/tmp/x pnpm start`) or in the program's environment. Most people set none of them.

Old names still work. Any `MYWORLD_*` variable is copied to the matching `OFFIVELLE_*` name when a program starts, unless the new name is already set. For example, `MYWORLD_HOME` becomes `OFFIVELLE_HOME`. This is in `packages/runtime/src/index.ts`.

The variables are grouped by what they do. Where a variable is "for tests", it exists so the test suite can point the app at a stand-in. Do not set it on a real computer.

## Where things are

| Variable | What it does |
|---|---|
| `OFFIVELLE_HOME` | The data folder. Default `~/.offivelle`. Holds `world.db`, `runtime/`, `backups/` and more. |
| `OFFIVELLE_VAULT` | The company's notes folder. Without it, the daemon uses the folder it remembered, or `~/Offivelle Vault` in a new desktop install, or `~/Documents/Offivelle Vault` from source. |
| `OFFIVELLE_RESOURCES` | Where the files that ship with the app live (floor plan, catalog, seed, the built web app). Set by the desktop app. From source it is the repository. Setting it also makes the daemon treat itself as packaged. |
| `OFFIVELLE_NO_MOVE` | Stops the one-time move of the old `~/.my-world` folder to `~/.offivelle`. For tests. |

## Ports and network

| Variable | What it does |
|---|---|
| `OFFIVELLE_DAEMON_PORT` | The daemon's port. Default 7430. |
| `OFFIVELLE_WEB_PORT` | The world page's port. Default 7431. |
| `OFFIVELLE_SERVE_WEB` | `1` makes the daemon serve the built web app on the web port. `pnpm start` sets it. |
| `OFFIVELLE_LAN` | `1` is phone mode: the page also listens on the home network and Tailscale. `pnpm start:phone` and `pnpm dev:phone` set it. |
| `OFFIVELLE_ALLOWED_HOSTS` | Comma-separated names the daemon also accepts as `Host` and `Origin` (for example a `ts.net` name). For your own server. It also makes the daemon treat every browser as remote. |
| `OFFIVELLE_PHONE_HTTPS_PORT` | Tailscale's HTTPS port for this world. Default 443. The desktop app gives every project but the first its own, because all worlds on one computer share one Tailscale name. |
| `OFFIVELLE_WORLD_ID` | Six letters and digits. Set by the desktop app for every project except the first. It goes into cookie names, container names and git branch names, so two worlds on one computer do not share them. |

## Programs the daemon starts

| Variable | What it does |
|---|---|
| `OFFIVELLE_CLAUDE_BIN` | The `claude` program to start. Default `claude`. |
| `OFFIVELLE_CODEX_BIN` | The `codex` program to start. |
| `OFFIVELLE_OPENAI_KEY` | Set by the daemon itself, for a Codex run billed to an OpenAI API key. It is passed to that one process. You do not set it. |
| `OFFIVELLE_MCP_NODE` | A Node program to run Library tools with. Without it the daemon uses its own Node, or a pinned download. |
| `OFFIVELLE_UV` | A `uv` program for Python tools. Without it the daemon downloads a pinned one. |
| `OFFIVELLE_CONTAINER_BIN` | The `container` program for container apps. Default `/usr/local/bin/container`. For tests. |
| `OFFIVELLE_GPU_HELPER` | The helper that asks the Mac's GPU how much memory local AI may use. The desktop app sets it. |
| `OFFIVELLE_VOICE_HELPER` | The helper for voice and for hearing Telegram voice notes. The desktop app sets it. |

## Timeouts and limits

| Variable | What it does |
|---|---|
| `OFFIVELLE_ACTION_WAIT_MS` | How long one app call waits for the owner's answer before the request is parked. Default 50000. |
| `OFFIVELLE_BRAIN_TEST_MS` | Timeout of "Test it" on a brain. Default 90000. |
| `OFFIVELLE_DOWNLOAD_STALL_MS` | A download with no data for this long is stopped. Default 45000. |
| `OFFIVELLE_APP_IDLE_MS` | Stops an installed app after this much idle time. Default: the item's own `idleMinutes`. |
| `OFFIVELLE_BOX_MAX` | How many bot computers may run at once. Default 2. |
| `OFFIVELLE_BOX_IDLE_MS` | Stops a bot computer after this much idle time. Default 15 minutes. |
| `OFFIVELLE_BOX_START_MS` | How long a bot computer may take to start. Default 90000. |
| `OFFIVELLE_BOX_IMAGE` | The image to start for a bot computer, instead of the pinned or built one. |
| `OFFIVELLE_BOX_IMAGE_DIR` | The folder with the files to build the bot computer image from. Default `computer/image` in the resources. |
| `OFFIVELLE_TELEGRAM_POLL_S` | The Telegram long-poll time, in seconds. Default 50. |
| `OFFIVELLE_MAP` | `off` keeps the Map's tools from the agents. For measuring what the Map saves. |
| `OFFIVELLE_UNSANDBOXED_AUTOMATIONS` | `1` lets automations run on a computer that has no safety box. Then only the check of the approved files protects you. Off by default. |

## Addresses of outside services

These default to the real services. Change them only to point the app at your own copy or at a stand-in.

| Variable | What it does |
|---|---|
| `OFFIVELLE_OLLAMA_URL` | Where Ollama is. Default `http://127.0.0.1:11434`. |
| `OFFIVELLE_OLLAMA_REGISTRY` | The registry used to measure the internet speed for model downloads. Default `https://registry.ollama.ai`. |
| `OFFIVELLE_CLUSTER_URL` | Where Offivelle Cluster is. Default `http://127.0.0.1:7420`. |
| `OFFIVELLE_CLUSTER_INSTALL_URL` | The Cluster install script. Default `https://offivelle.com/cluster/install.sh`. |
| `OFFIVELLE_CATALOG_URL` | The list of local models. The desktop app sets it when an update site is known. |
| `OFFIVELLE_COMPOSIO_URL` | Composio's API. Default `https://backend.composio.dev`. |
| `OFFIVELLE_COMPOSIO_CONNECT_URL` | Composio's MCP address. Default `https://connect.composio.dev/mcp`. |
| `OFFIVELLE_TELEGRAM_API` | Telegram's API. Default `https://api.telegram.org`. |
| `OFFIVELLE_OAUTH_CLIENT_ID_URL` | The address of the app's OAuth client metadata, if one is published. |
| `OFFIVELLE_NPM_REGISTRY` | npm registry used to check how new a Library package is. Default `https://registry.npmjs.org`. |
| `OFFIVELLE_PYPI_URL` | PyPI address for the same check. Default `https://pypi.org`. |
| `OFFIVELLE_OSV_URL` | The vulnerability database for Library checks. Default `https://api.osv.dev`. |
| `OFFIVELLE_SKILLS_URL` | The skills directory searched in the Library. Default `https://skills.sh`. |

## Reports and updates

| Variable | What it does |
|---|---|
| `OFFIVELLE_USAGE_URL` | Where anonymous usage counts go, after the owner says yes. Without it nothing can be sent. |
| `OFFIVELLE_REPORT_URL` | Where crash reports and problem reports go, after the owner says yes. Without it the app cannot send them. |
| `OFFIVELLE_APP_VERSION` | The app's version. The desktop app sets it. From source the version comes from the repository's `package.json`. |

## Set for scripts

The daemon sets these for an automation's script. You do not set them. See [Automations helper](automations-helper.html).

| Variable | What it does |
|---|---|
| `OFFIVELLE_MCP_URL` | The daemon's `/mcp` address. |
| `OFFIVELLE_RUN_TOKEN` | The run's token. Also used to give Codex its MCP token. |
| `OFFIVELLE_MCP_SOCKET` | On Linux, a socket file that leads to the daemon for scripts with no network. |
| `OFFIVELLE_INPUT_FILE` | A file with what started the run: a webhook body or a dropped file. |

## Other

| Variable | What it does |
|---|---|
| `OFFIVELLE_EXPORT_PASSWORD` | The password for `pnpm offivelle export` and `import`, so they can run without a terminal. |
| `OFFIVELLE_RESTORE_BACKUP` | `1` makes the desktop app use the backup without asking when the data file is damaged. For a computer nobody sits at. |
| `OFFIVELLE_PUBLISHER_KEY` | The key that signs the local-model list. Used by `pnpm models:catalog` and the release workflow. |
| `OFFIVELLE_UPDATE_URL` | The public address of the update site. Used by the release workflow and `electron-builder.yml`. |
| `OFFIVELLE_DOWNLOADS`, `OFFIVELLE_APPS_DIR`, `OFFIVELLE_BIN_DIR`, `OFFIVELLE_ALLOW_UNSIGNED` | Settings of the Mac install script `scripts/install/install.sh`, for testing it. |

## For tests only

| Variable | What it does |
|---|---|
| `OFFIVELLE_BOX_RUNTIME` | A stand-in program for the container runtime, or `none`. |
| `OFFIVELLE_CLUSTER_ANY` | `1` pretends this computer can run Cluster. |
| `OFFIVELLE_IMPORT_CLAUDE`, `OFFIVELLE_IMPORT_OPENCLAW`, `OFFIVELLE_IMPORT_HERMES` | Where the importers look for another app's files. |
| `OFFIVELLE_SMOKE`, `OFFIVELLE_SMOKE_WAIT`, `OFFIVELLE_SMOKE_ROOM` | The desktop app's smoke test: open the world, save a picture, quit. |

The end-to-end tests also set `HOME`, `OFFIVELLE_HOME`, `OFFIVELLE_VAULT`, the two ports and the stand-in program variables above. See `e2e/harness.ts`.
