# Offivelle Bots on your own server

Run your world 24/7 on a small Linux server you rent, so agents, automations and your Telegram bot
keep working while your Mac sleeps. You still watch it in the browser (Mac or phone) — privately,
through [Tailscale](https://tailscale.com), with **no public ports**.

> Your Claude and ChatGPT plans are for your own use. Sign in to them on *your* server, for *your*
> company. Don't share one server's world between different people — that needs API keys (later).

## What you need

- A Linux server: 2 CPUs and 4 GB RAM is enough (agents' brains run in the cloud, not on it).
  Any provider works (Hetzner, DigitalOcean, AWS Lightsail, a home server…). Ubuntu 24.04 is a
  good choice.
- Docker on the server ([install](https://docs.docker.com/engine/install/)).
- Tailscale on the server **and** on your Mac/phone ([install](https://tailscale.com/download)) —
  your private network; nothing is opened to the internet.

## 1. Start it

On the server:

```bash
git clone <your Offivelle Bots repository> offivelle && cd offivelle
docker compose up -d --build        # first build takes a few minutes
```

Offivelle Bots now runs on the server's `127.0.0.1:7431` (the world) and `127.0.0.1:7430` (the daemon) —
reachable only from the server itself.

## 2. Reach it privately (Tailscale)

```bash
sudo tailscale up                    # sign the server into your tailnet
sudo tailscale serve --bg 7431       # https://<server-name>.<tailnet>.ts.net → the world
tailscale serve status               # shows that https name
```

Tell Offivelle Bots that name (it refuses requests addressed to any other name — protection against
DNS rebinding):

```bash
echo "OFFIVELLE_ALLOWED_HOSTS=<server-name>.<tailnet>.ts.net" > .env
docker compose up -d
```

## 3. Sign in to the brains — on the server, with your own accounts

```bash
docker compose exec -it offivelle claude          # Claude: follow the sign-in link, then /exit
docker compose exec -it offivelle codex login     # Codex / ChatGPT plan (optional)
```

The sign-ins stay in the container's volume (`owner-home`), so they survive restarts and updates.
Offivelle Bots never reads or copies them.

## 4. Open your world

```bash
docker compose exec offivelle ./node_modules/.bin/tsx apps/cli/src/index.ts url
```

Open the `https://…ts.net/?token=…` link on any device in your tailnet (Mac, phone). The token
signs you in once; keep the link private. For your phone, also link Telegram (🔌 Apps → Telegram)
— it works from the server too, nothing to open.

## Move your existing world from the Mac

On the Mac (Offivelle Bots may keep running):

```bash
pnpm offivelle export                    # asks for a password; writes ~/.offivelle/exports/offivelle-<date>.mwx
# add --with-keys to bring connector keys (Notion, email…) too
scp ~/.offivelle/exports/offivelle-*.mwx <server>:offivelle/
```

On the server:

```bash
docker compose stop
docker compose run --rm -v "$PWD/offivelle-<date>.mwx:/tmp/world.mwx" offivelle \
  ./node_modules/.bin/tsx apps/cli/src/index.ts import /tmp/world.mwx --force
docker compose start
```

The export is encrypted with your password (AES-256-GCM); without the password it is unreadable,
and a changed file is refused. It holds the history, agents' folders, automations, made objects
and the company vault — never Offivelle Bots' access tokens or your Claude/Codex sign-ins. If you
brought keys and Telegram is linked, disconnect Telegram on the Mac (one bot, one world).

## Automations on a server

*Tested 2026-10-06 with the image built from this repository: the world and the daemon answer, Claude
Code 2.1.291 and Codex 0.160.1 are inside, it runs as a normal user; with Docker's default profile the
box is unavailable (automations refuse), and with `seccomp=unconfined` a script could write only its
own folder, could not read Offivelle Bots' keys, and had no internet unless allowed.*

Automations run in a **bubblewrap** box on Linux. Docker's default security profile blocks the
kernel feature bubblewrap needs, so out of the box automations **refuse to run** (they say so in
🔁). To allow them, uncomment `security_opt: [seccomp=unconfined]` in `compose.yaml` — the
container still has no extra capabilities, and each script still gets its own box: the whole
system read-only, only its folder writable, your sign-ins hidden. On Linux a script without
internet has no network at all (it reads the vault directly); allow internet for scripts that use
connected apps.

## Update

```bash
git pull && docker compose up -d --build
```

## Good to know

- **Programs on the server** (MCP servers that run as a program, the Owner terminal) can only be
  added from the server itself, not over Tailscale — use `docker compose exec -it offivelle bash`.
  They run in the same box as automations (only their own folder and the folders you choose are
  writable), so they also need `seccomp=unconfined` — or full access, if you trust them completely.
- **Backups**: the world backs itself up daily inside the volume (`~/.offivelle/backups`); make an
  export now and then and keep it somewhere else.
- **Local models** (Ollama): run Ollama on the server and set `OFFIVELLE_OLLAMA_URL` in `.env`.
