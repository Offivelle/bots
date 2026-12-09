#!/bin/sh
# Offivelle Bots — install with one command:
#
#   curl -fsSL https://offivelle.com/install | sh
#
# What it does, on a Mac (macOS 13 or newer, Apple silicon or Intel):
#   1. reads the newest release from Offivelle Bots' download site (the same feed the app updates from),
#   2. downloads the app for this Mac and checks it against the fingerprint (SHA-512) in that feed,
#   3. checks Apple's signature (a Developer ID app, notarized by Apple),
#   4. puts Offivelle Bots in Applications and adds an `offivelle` command for the Terminal,
#   5. opens Offivelle Bots, where a short setup starts: your computer, your AI and models, the apps
#      you use, what your team can do, about you, and a first job.
# Nothing else is installed and nothing runs as administrator. Your AI logins stay with their own
# apps (Claude Code, Codex); this script never sees them.
#
# Options (after `sh -s --`):  --reinstall  replace an installed copy  ·  --no-open  don't open it
# Settings for testing: OFFIVELLE_DOWNLOADS (download site), OFFIVELLE_APPS_DIR, OFFIVELLE_BIN_DIR,
# OFFIVELLE_ALLOW_UNSIGNED=1 (test builds that Apple hasn't signed).

set -eu

# Filled in when the website is built (apps/site); OFFIVELLE_DOWNLOADS overrides it.
DOWNLOADS_DEFAULT='@@DOWNLOADS@@'
APP_NAME='Offivelle Bots'
# What the app was called before: a copy under that name is replaced, not left beside the new one.
OLD_APP_NAME='Offivelle'
BUNDLE_ID='com.theorist.offivelle'

say() { printf '%s\n' "$*"; }
step() { printf '\033[1m›\033[0m %s\n' "$*"; }
fail() {
  printf '\033[31m✗\033[0m %s\n' "$*" >&2
  exit 1
}

main() {
  reinstall=0
  open_after=1
  for arg in "$@"; do
    case "$arg" in
      --reinstall) reinstall=1 ;;
      --no-open) open_after=0 ;;
      *) fail "Unknown option: $arg (use --reinstall or --no-open)" ;;
    esac
  done

  downloads=${OFFIVELLE_DOWNLOADS:-$DOWNLOADS_DEFAULT}
  case "$downloads" in
    @@*) fail "This copy of the installer has no download site set. Get it from https://offivelle.com/install" ;;
  esac
  downloads=${downloads%/}

  # ── This computer ────────────────────────────────────────────────────────
  [ "$(uname -s)" = Darwin ] || fail "Offivelle Bots runs on Macs for now (Windows is next). See https://offivelle.com"
  major=$(sw_vers -productVersion | cut -d. -f1)
  [ "$major" -ge 13 ] || fail "Offivelle Bots needs macOS 13 (Ventura) or newer; this Mac has $(sw_vers -productVersion)."
  # Apple silicon even when this shell runs under Rosetta.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then
    chip='Apple silicon'
    arch=arm64
  else
    chip='Intel'
    arch=x64
  fi

  apps=${OFFIVELLE_APPS_DIR:-}
  if [ -z "$apps" ]; then
    if [ -w /Applications ]; then apps=/Applications; else apps="$HOME/Applications"; fi
  fi
  target="$apps/$APP_NAME.app"
  bin=${OFFIVELLE_BIN_DIR:-$HOME/.local/bin}

  if [ -d "$target" ] && [ "$reinstall" = 0 ]; then
    have=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$target/Contents/Info.plist" 2>/dev/null || echo '?')
    say "$APP_NAME $have is already installed in $apps — it updates itself."
    say "To install it again: curl -fsSL https://offivelle.com/install | sh -s -- --reinstall"
    add_command "$target" "$bin"
    [ "$open_after" = 1 ] && open "$target"
    exit 0
  fi

  # ── The newest release ───────────────────────────────────────────────────
  work=$(mktemp -d "${TMPDIR:-/tmp}/offivelle-install.XXXXXX")
  trap 'status=$?; rm -rf "$work"; exit $status' EXIT
  trap 'exit 130' INT TERM
  step "Finding the newest $APP_NAME for this Mac ($chip)…"
  curl -fsSL --proto '=https,http' "$downloads/latest-mac.yml" -o "$work/feed.yml" ||
    fail "Couldn't reach $downloads — check your internet connection and try again."
  version=$(sed -n 's/^version: *//p' "$work/feed.yml" | head -1 | tr -d "'\"")
  # Each file in the feed: "- url: <name>" then "sha512: <base64>".
  pick=$(awk -v arch="$arch" '
    /^ *- url: / { url = $3 }
    /^ *sha512: / && url != "" {
      mine = url ~ /-mac\.zip$/ && (arch == "arm64" ? url ~ /-arm64-mac\.zip$/ : url !~ /arm64/)
      if (mine && !found) { print url " " $2; found = 1 }
      url = ""
    }
  ' "$work/feed.yml")
  [ -n "$pick" ] || fail "The download site has no $APP_NAME for $chip Macs yet."
  file=${pick%% *}
  sha=${pick#* }
  case "$file" in
    */* | ..*) fail "The download site's list looks wrong (unexpected file name)." ;;
  esac

  step "Downloading $APP_NAME ${version}…"
  curl -fL --progress-bar --proto '=https,http' "$downloads/$file" -o "$work/app.zip" ||
    fail "The download stopped — try again."
  got=$(openssl dgst -sha512 -binary "$work/app.zip" | base64 | tr -d '\n')
  [ "$got" = "$sha" ] || fail "The download doesn't match its fingerprint, so it wasn't installed. Try again later."

  # ── Apple's signature ────────────────────────────────────────────────────
  ditto -x -k "$work/app.zip" "$work/unpacked" || fail "Couldn't unpack the download."
  app="$work/unpacked/$APP_NAME.app"
  [ -d "$app" ] || fail "The download didn't contain $APP_NAME.app."
  if spctl --assess --type execute "$app" 2>/dev/null; then
    step "Signed by its developer and checked by Apple."
  elif [ "${OFFIVELLE_ALLOW_UNSIGNED:-}" = 1 ]; then
    say "  (a test build that Apple hasn't checked — installing because OFFIVELLE_ALLOW_UNSIGNED=1)"
  else
    fail "This download isn't signed and checked by Apple, so it wasn't installed."
  fi

  # ── Install ──────────────────────────────────────────────────────────────
  if pgrep -xq "$APP_NAME" || pgrep -xq "$OLD_APP_NAME"; then
    fail "$APP_NAME is open — quit it (⌘Q) and run this again."
  fi
  mkdir -p "$apps"
  step "Putting $APP_NAME in ${apps}…"
  rm -rf "$target"
  ditto "$app" "$target" || fail "Couldn't copy $APP_NAME into $apps."
  # The earlier name's copy, if it is ours: the same app, so it goes (its settings and company stay).
  old="$apps/$OLD_APP_NAME.app"
  if [ -d "$old" ] && [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$old/Contents/Info.plist" 2>/dev/null)" = "$BUNDLE_ID" ]; then
    rm -rf "$old"
  fi
  add_command "$target" "$bin"

  say ''
  say "✓ $APP_NAME $version is installed."
  if [ "$open_after" = 1 ]; then
    say "  Opening it now — a short setup will guide you."
    open "$target"
  else
    say "  Open it from $apps, or type: offivelle"
  fi
}

# `offivelle` in the Terminal: opens the app (and can update or remove it).
add_command() {
  mkdir -p "$2"
  cat >"$2/offivelle" <<EOF
#!/bin/sh
# Offivelle Bots from the Terminal (added by the installer).
case "\${1:-open}" in
  open) exec open "$1" ;;
  update) exec sh -c 'curl -fsSL https://offivelle.com/install | sh -s -- --reinstall' ;;
  uninstall)
    pgrep -xq "$APP_NAME" && { echo "Quit $APP_NAME first (⌘Q)."; exit 1; }
    rm -rf "$1" "\$0"
    echo "$APP_NAME is removed. Your company (~/.offivelle) and its vault (the Offivelle Vault folder in your home folder) are kept — delete them yourself if you want them gone."
    ;;
  *) echo "usage: offivelle [open | update | uninstall]"; exit 1 ;;
esac
EOF
  chmod 755 "$2/offivelle"
  case ":$PATH:" in
    *":$2:"*) ;;
    *) say "  To use the offivelle command, add this to your shell profile: export PATH=\"$2:\$PATH\"" ;;
  esac
}

main "$@"
