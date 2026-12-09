# Offivelle Bots on your own server (Linux). Guide: docs/cloud.md
#   docker compose up -d --build
# Sign in to Claude / Codex *inside* the container with your own account (docker compose exec …).

FROM node:24-bookworm-slim AS build
ENV CI=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY . .
# Everything but the Mac app (Electron) — the server needs the daemon, the web app and the CLI.
RUN pnpm install --frozen-lockfile \
    --filter "offivelle" --filter "@offivelle/daemon..." --filter "@offivelle/web..." --filter "@offivelle/cli..." \
  && pnpm --filter @offivelle/web build

FROM node:24-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
# git: the vault's history · bubblewrap: the automations' box · tini: clean shutdowns.
RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap git ca-certificates tini python3 \
  && rm -rf /var/lib/apt/lists/*
# The agents' brains: the official CLIs, unmodified. You sign in to them yourself.
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force
RUN useradd --create-home --shell /bin/bash owner
COPY --from=build --chown=owner:owner /app /app
USER owner
WORKDIR /app
ENV OFFIVELLE_SERVE_WEB=1 OFFIVELLE_VAULT=/home/owner/Offivelle-Vault
# The daemon listens on 127.0.0.1 only; reach it through Tailscale (see docs/cloud.md).
ENTRYPOINT ["tini", "--"]
CMD ["./node_modules/.bin/tsx", "apps/daemon/src/index.ts"]
