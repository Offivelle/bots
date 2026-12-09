# Offivelle Bots for Mac

The desktop app: download, open, choose your AI brain, and your company starts working — no Terminal.

## What it does
- Starts the Offivelle Bots daemon (bundled into one file) in its own process, or uses one that's already
  running (`pnpm start`). Busy ports? It takes the next free pair instead of failing.
- Opens your world in its own window, signed in with a cookie (no token in any URL). Links to the web
  open in your browser.
- Lives in the menu bar when the window is closed — agents keep working, and idle costs nothing. The
  menu shows who's working and who needs you, and has Pause all and the kill switch. You get a
  notification when someone needs your OK.
- Finds `claude`, `codex` and `npx` even when opened from Finder (it asks your login shell for PATH).
- New installs keep company memory in `~/Offivelle Vault` (no Documents-folder prompt), and use git
  for it only when Apple's developer tools are installed (no "install developer tools" pop-up).
- Looks like a Mac app: the traffic lights sit in the world's Liquid Glass top bar, Offivelle Bots →
  Settings… (⌘,) opens Settings, the world follows your Mac's accent color and light/dark mode, and
  Settings → Mac app has Open at login, notifications and Check for updates.
- Two downloads: Apple silicon (`Offivelle-<version>-arm64.dmg`, the main one) and Intel Macs
  (`Offivelle-<version>.dmg`). Not one universal app, which would double the size for nine in ten
  Macs. On Intel, local AI models run on the processor (slow), so the device check points to
  ChatGPT or Claude. macOS 26 is the last macOS for Intel Macs: plan to stop Intel builds around 2028.
  A website can't tell the chip apart (Safari reports "Intel" on every Mac), so show both buttons.

## Build it

```bash
pnpm --filter @offivelle/desktop start     # stage and run from source (uses your repo files)
pnpm --filter @offivelle/desktop dist      # web build + stage + DMG/zip (Apple silicon and Intel) in apps/desktop/release
```

`scripts/bundle.ts` stages the app in `apps/desktop/stage/`:
- `daemon.mjs`, `main.cjs` and `preload.cjs` (esbuild);
- the native database module, installed with npm apart from the pnpm workspace, so packaging never
  touches the copies the dev daemon uses.

The web app (`apps/web/dist`), catalog, seed, starter jobs and floor plan ship as resources
(`electron-builder.yml`). Offivelle Bots' own company brief is never shipped.

The app icon is an Icon Composer document, `build/AppIcon.icon` (SVG layers: three glass rooms,
their lights and a gold floor; white plate in light mode, graphite in dark). electron-builder
compiles it with Xcode's `actool` (Xcode 26 or newer) into `Assets.car` for macOS 26+ — default,
dark, clear and tinted looks — plus an `.icns` for older macOS. Edit it in Icon Composer
(Xcode → Open Developer Tool), or preview it from the command line:

```bash
ictool="/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool"
"$ictool" build/AppIcon.icon --export-image --output-file /tmp/icon.png --platform macOS \
  --rendition Dark --width 512 --height 512 --scale 1   # Default, Dark, ClearLight, TintedDark…
```

`build/icon.png` is the same icon on Apple's 824-pixel grid, for other platforms later.

## Signing, notarizing and updates
Signing needs the Apple Developer account (the Account Holder makes these once, then adds them as
GitHub secrets for the `Release — Offivelle Bots for Mac` workflow — never in chat or in the repo):

| What | Secret (CI) | Local equivalent |
|---|---|---|
| Developer ID Application certificate (.p12, base64) | `MAC_CERT_P12_BASE64` | `CSC_LINK` |
| its password | `MAC_CERT_PASSWORD` | `CSC_KEY_PASSWORD` |
| App Store Connect **Team** API key (.p8, base64 — it downloads only once) | `APPLE_API_KEY_BASE64` | `APPLE_API_KEY` = path to the .p8 |
| key id / issuer id | `APPLE_API_KEY_ID` / `APPLE_API_ISSUER` | same names |
| publisher key that signs the local-model list | `OFFIVELLE_PUBLISHER_KEY` | `~/.offivelle/runtime/publisher.key` |

Updates and downloads come from your own site (Cloudflare R2 — egress is free):

| What | Where |
|---|---|
| the public address of the bucket, e.g. `https://download.example.com/mac` | variable `OFFIVELLE_UPDATE_URL` |
| bucket name | variable `R2_BUCKET` |
| R2 API token | secrets `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT` |

Without the certificate, CI makes an unsigned test build (`CSC_IDENTITY_AUTO_DISCOVERY=false pnpm
--filter @offivelle/desktop dist` does the same locally); macOS then asks "open anyway?". Updates only
work in signed builds: macOS checks that an update is signed by the same developer.

**Releasing:** set the version in `apps/desktop/package.json`, commit, then tag and push it:
`git tag v0.2.0 && git push origin v0.2.0`. The workflow tests, refreshes the local-model list,
builds, signs, notarizes, smoke-tests, checks the signatures, and uploads the files to your site —
the update feed (`latest-mac.yml`) last. Installed apps check every 4 hours, download in the
background and install on quit (or at once with "Restart to update" in the menu bar).
- **Beta:** a tag like `v0.3.0-beta.1` publishes to the beta channel; only beta builds follow it.
- **Slow rollout:** add `stagingPercentage: 10` to `latest-mac.yml` on your site, then raise it.
- **Undo a bad release:** publish a higher version (updates never go backwards).
- **Bundle id:** `appId` in `electron-builder.yml` is a placeholder. Set the final one before the
  first signed release: changing it later breaks updates and the app's saved permissions.

The local-model list also refreshes every day (`.github/workflows/models-catalog.yml`) and goes to
`<update site>/models/catalog.json`; the app reads it there and keeps its built-in copy otherwise.

## Check it
Smoke test: open the world, save a picture of the window, quit.

```bash
OFFIVELLE_HOME=/tmp/mw OFFIVELLE_DAEMON_PORT=7550 OFFIVELLE_SMOKE=/tmp/smoke.png \
  apps/desktop/release/mac-arm64/Offivelle.app/Contents/MacOS/Offivelle
```

`pnpm check:onboarding <brain>` runs the first-run screens end to end against a fresh world and
times how long it takes to get the first finished work.

The daemon's log is in `~/Library/Logs/Offivelle/daemon.log` (also under "Show log" in the menu bar).
