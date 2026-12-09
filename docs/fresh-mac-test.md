# Fresh-Mac test (the "3 minutes, no Terminal" check)

**Goal:** a person who has never used Offivelle Bots opens the app and gets their first finished work in under 3
minutes, without opening Terminal. Run this on the **other Mac**, the one that has never run Offivelle Bots.
Each run takes about 15 minutes. Do one run per brain: ChatGPT, Claude, and free local.

## 1. Before you start: what this Mac has

Open Terminal **only for this step**, paste these lines, and copy the answers into the results table
below:

```sh
sw_vers -productVersion; uname -m
xcode-select -p 2>&1 | head -1
command -v claude codex ollama node git || true
ls -d ~/.offivelle ~/"Offivelle Vault" 2>/dev/null || echo "no Offivelle Bots data"
```

- **`xcode-select`** should print *"unable to get active developer directory"*. That means Apple's
  developer tools are **not** installed, which is how a normal person's Mac looks. If it prints a folder
  instead, this Mac can't show the old "install developer tools" pop-up. Write that down; the rest of the
  test still counts.
- **`command -v`** lists which AI programs are already installed. A truly fresh Mac shows none of them.

## 2. Get the app onto the Mac

- **Until the app is signed:**
  - Build it on the main Mac: `pnpm --filter @offivelle/desktop dist`.
  - The result is `apps/desktop/release/Offivelle-<version>-arm64.dmg` (Apple silicon), or the one without `-arm64` for an Intel Mac.
  - Send it with **AirDrop**, so macOS treats it like a download. A USB stick hides the warnings real
    people see.
- **Once it's signed:** download it from the website instead. That's the real path.

## 3. The run (start a stopwatch on your phone)

| # | Do this | Write down |
|---|---|---|
| 1 | Open the DMG and drag Offivelle Bots to Applications. | |
| 2 | Open Offivelle Bots from Applications. **Start the stopwatch.** If macOS blocks it (unsigned builds only): System Settings → Privacy & Security → **Open Anyway**. | Was it blocked? How many clicks to get past it? |
| 3 | The office appears. | Time |
| 4 | **Device check**, then **choose a brain**: | Time when signed in |
| | **ChatGPT**: press it; a code appears; sign in with ChatGPT in the browser. | |
| | **Claude**: Install Claude, then Sign in; a small terminal opens and then the browser. **No "install developer tools" window should appear.** | Did any other window or pop-up appear? |
| | **Free on this Mac**: follow the Ollama steps, then let the model download. (The 3 minutes start after the download.) | Download size and time |
| 5 | Connect, Apps, Hands: skip everything optional. | |
| 6 | About you: type a business name and one line about it. | |
| 7 | Pick a starter job. Wait until it shows **done**. **Stop the stopwatch.** | **Time to first result** |
| 8 | Open the result. Is it actually useful? | 1–5 |

**Also note:** every error message (take a screenshot), every moment you weren't sure what to press, and
anything that asked for a password.

## 4. Quick extras (5 minutes, on one of the runs)

- **Settings → Appearance → Language:** switch to another language and back.
- **Settings → Phone:** turn on Wi-Fi access and open the address on your phone (same Wi-Fi).
- **Share my office:** make the picture and the timelapse.
- **Library:** install one small app, such as Excalidraw. A bigger app also asks for the Mac password for Apple's container tool. That's expected, and it should say that macOS is asking.

## 5. Reset between runs (test Mac only)

These lines **delete** Offivelle Bots' data on this Mac: the company, its memory and settings. Use them only
on the test Mac.

```sh
osascript -e 'quit app "Offivelle Bots"'
rm -rf ~/.offivelle ~/"Offivelle Vault" ~/Library/Application\ Support/Offivelle
```

Signing out of the AI is separate:
- **Claude:** `claude auth logout`.
- **ChatGPT:** Offivelle Bots' own copy of Codex lives in `~/.offivelle`, so the line above already removes it.

## Results

| Run | Brain | macOS / chip | Dev tools installed? | Blocked at open? | Pop-ups | Time to office | Time to signed in | **Time to first result** | Useful (1–5) | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | ChatGPT | | | | | | | | | |
| 2 | Claude | | | | | | | | | |
| 3 | Local | | | | | | | | | |

**Pass:**
- Every run under 3 minutes (Local: counted after the download).
- No Terminal needed.
- No "install developer tools" pop-up.
- The result is useful (4 or more).
