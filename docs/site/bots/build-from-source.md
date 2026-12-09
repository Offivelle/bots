# Build from source

This page shows how to get the Offivelle Bots code, run it on your computer, check your changes and build the desktop app yourself. Most people should [install the app](install-mac.html) instead.

## What you need

- **Node 24.11 or newer.** The repository sets `engines.node` to `>=24.11`. The test machines use 24.11.1.
- **pnpm 9.15.4.** The repository pins it in `packageManager`. With Corepack (it comes with Node) you do not install it yourself.
- **git.**
- **Claude Code** (`claude`) signed in to your own plan, if you want real bots to work. **Codex** (`codex`) is optional, for a ChatGPT plan. The tests do not need either one: they use stand-in programs.
- **macOS or Linux.** Running from source on Windows is still being tested.
- **Google Chrome**, only for `pnpm e2e`.

## Get the code and install

```sh
git clone <the Offivelle Bots repository> offivelle
cd offivelle
corepack enable
pnpm install
```

This is a pnpm workspace. The folders under `apps/` and `packages/` are the workspace packages (names start with `@offivelle/`). See [Architecture](architecture.html) for what each one does.

## Run it from source

```sh
pnpm start
```

`pnpm start` builds the web app (`apps/web`), then starts the daemon with `OFFIVELLE_SERVE_WEB=1`. One process serves everything:

- the daemon on `http://127.0.0.1:7430`
- the world page on `http://localhost:7431`

The daemon prints a sign-in link when it starts. You can also run `pnpm offivelle open` (opens it in your browser, signed in) or `pnpm offivelle url` (prints the link).

Your data goes to `~/.offivelle`. To use another folder, set `OFFIVELLE_HOME`. See [Run the daemon](run-the-daemon.html) and [Environment variables](environment-variables.html).

> **Tip:** `pnpm dev` starts the daemon and a Vite server that reloads the page as you edit. Vite serves the world on port 7431 and sends `/v1` requests to the daemon on 7430.

## Run the desktop app from source

The desktop app is Electron. It starts the daemon itself, so you do not need `pnpm start` first.

```sh
pnpm --filter @offivelle/desktop start
```

This runs `scripts/bundle.ts`, which stages the app in `apps/desktop/stage/`, then starts Electron on that folder. The staging step:

- bundles the daemon into one file, `daemon.mjs`, with esbuild
- bundles Electron's main process (`main.cjs`) and the preload bridge (`preload.cjs`)
- installs the native database module (`better-sqlite3`) with npm, apart from the pnpm workspace, and rebuilds it for Electron
- builds the small Swift helpers for speech, voice and the GPU check, on a Mac

The app reads the web build from `apps/web/dist`. Build it first with `pnpm --filter @offivelle/web build` if you have not run `pnpm start`.

## Check your changes

Two commands decide whether a change is ready. Run both.

```sh
pnpm check
pnpm e2e
```

`pnpm check` runs these in order and stops at the first one that fails:

1. `pnpm typecheck`: TypeScript, in every package.
2. `pnpm lint`: `biome check .`
3. `pnpm test`: the unit tests (Vitest), for every `*.test.ts` under `apps/` and `packages/`.
4. `pnpm assets:check`: a licence and safety audit (see [Contributing](contributing.html)).
5. `pnpm i18n --check`: every text on screen is in the list and in every language.

`pnpm e2e` builds the web app, then runs the Playwright tests in `e2e/` with installed Chrome. Each test starts its own throwaway world: its own home folder, vault and ports, with stand-ins for `claude` and `codex`. Nothing touches your real `~/.offivelle`. To run one test file:

```sh
pnpm exec playwright test e2e/boot.spec.ts
```

`pnpm check` and `pnpm e2e` are separate. A green `pnpm check` does not run the click-through tests.

## Build the desktop app

Each script builds the web app, stages the app and packages it with electron-builder. Run each on its own system. The release workflow does the same, on one machine per system.

```sh
pnpm --filter @offivelle/desktop dist         # Mac: DMG and zip, Apple silicon and Intel
pnpm --filter @offivelle/desktop dist:win     # Windows: NSIS installer (x64)
pnpm --filter @offivelle/desktop dist:linux   # Ubuntu: .deb and AppImage, for the chip you build on
```

The files go to `apps/desktop/release/`. The packaging settings are in `apps/desktop/electron-builder.yml`.

- **Signing.** Without a certificate, build an unsigned test app. macOS then asks "open anyway?".

  ```sh
  CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --filter @offivelle/desktop dist
  ```

- **Mac icon.** The icon is an Icon Composer document. Compiling it needs Xcode 26 or newer.
- **Updates.** Updates work only in signed builds.
- **Bundle id.** `appId` in `electron-builder.yml` is `com.theorist.offivelle`. Do not change it for a signed release that people already have: updates and saved permissions would break.

`apps/desktop/README.md` lists the signing secrets and the release steps.

## Other build scripts

| Command | What it does |
|---|---|
| `pnpm site:build` | Builds the website (`apps/site`) into `apps/site/dist`. |
| `pnpm site:preview` | Serves the built website. |
| `pnpm demo:build` | Builds the browser demo of the office. |
| `pnpm world:build` | Rebuilds the 3D building and people with Blender 5.2 or newer. The built world is already in the repository: rebuild only after you change the floor plan or the art. |
| `pnpm assets:fetch` | Downloads the pinned CC0 and MIT art that `world:build` needs. |

Next: [Contributing](contributing.html).
