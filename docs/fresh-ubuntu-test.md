# Fresh-Ubuntu test

**Goal:** a person who has never used Offivelle Bots installs it on Ubuntu and gets their first
finished work in a few minutes. Run it on Ubuntu 24.04 Desktop (a computer or a virtual machine)
that has never run Offivelle Bots. About 20 minutes per run; one run per brain: ChatGPT and Claude.

The automatic tests already cover: the app's own tests on Ubuntu, building the packages, and
starting the app once. What only a person can check is below.

## 1. Before you start: what this computer has

Open **Terminal** for this step, paste these lines, and copy the answers into the results table:

```sh
lsb_release -ds; uname -m; echo "$XDG_SESSION_TYPE"
command -v claude codex ollama node git bwrap || true
ls -d ~/.offivelle ~/"Offivelle Vault" 2>/dev/null || echo "no Offivelle Bots data"
glxinfo -B 2>/dev/null | grep -E "renderer string|Accelerated" || echo "glxinfo is not installed"
bwrap --ro-bind / / true && echo "the safety box works" || echo "the safety box is blocked"
```

- **Renderer:** `llvmpipe` (usual in a virtual machine without 3D switched on) means there is no
  graphics card the app can use: the app should then open in the **Chat view**.
- **The safety box:** write down whether it works or is blocked *before* the app is installed, and
  again after (step 4).
- **`$XDG_SESSION_TYPE`** says `wayland` or `x11`. Write it down.

## 2. Get the app onto the computer

Download `Offivelle-Bots-<version>-amd64-linux.deb` in the browser (`arm64` on an ARM computer,
which is what a virtual machine on an Apple silicon Mac is).

## 3. The run (start a stopwatch on your phone)

| # | Do this | Write down |
|---|---|---|
| 1 | Open the downloaded file and choose **Install** (it asks for your password). If double-click does not offer it: `sudo apt install ./Offivelle-Bots-*.deb` in Terminal. | Which way worked? Any warning? |
| 2 | Open **Offivelle Bots** from the app list. **Start the stopwatch.** | Does it have an icon? Does it open? |
| 3 | The first screen appears. | Time. Chat view or 3D office? Does that match step 1? |
| 4 | **Choose a brain**: | Time when signed in |
| | **ChatGPT**: press it; a code appears; sign in with ChatGPT in the browser. | |
| | **Claude**: Install Claude Code, then Sign in; a small terminal appears on the setup screen and the browser opens claude.ai. | Did the browser open by itself? |
| 5 | Press **Test it** for the brain. | What it says |
| 6 | About you: type a business name and one line about it. | |
| 7 | Pick a starter job. Wait until it shows **done**. **Stop the stopwatch.** | **Time to first result** |
| 8 | Open the bot's Screen while it works. | Do steps appear in plain words? |

**Also note:** every error message (take a screenshot) and every moment you were not sure what to
press.

## 4. Things that are different on Ubuntu (5 minutes)

- **The safety box:** run the last line of step 1 again. Then open the **Library**. If the box is
  blocked, a note at the top should say so and point to the Help page; if it works, install the
  tool **"Files"** and ask a bot to use it.
- **Tray:** close the window. Is there an icon in the top bar? (Ubuntu shows it only with its
  "AppIndicator" extension, which is on by default.) Do bots keep working? Open the window again
  from the icon or from the app list.
- **Open at login:** in Settings switch on **Open at login**. The file
  `~/.config/autostart/offivelle-bots.desktop` should appear. Log out and in: the app should start.
- **Menu:** File has Settings and Quit; Help has About.
- **Stop:** give a longer job, then press **Stop**. `pgrep -fa "claude|codex"` should show nothing
  of that job after a few seconds.
- **Remove:** `sudo apt remove offivelle-bots`. Your data folder `~/.offivelle` should still be there.

## 5. The AppImage (one short run)

Download `Offivelle-Bots-<version>-x86_64-linux.AppImage` (or `arm64`), allow it to run
(right-click → Properties → "Executable as Program", or `chmod +x`), and open it.

- Does it open? On Ubuntu 24.04 it is expected NOT to: an AppImage needs the FUSE 2 library, which
  Ubuntu no longer installs by itself (the automatic test run sees the same). Write down the exact
  message. After `sudo apt install libfuse2t64` it should start; the `.deb` is the recommended way
  on Ubuntu.

## 6. Reset between runs (test computer only)

These lines **delete** Offivelle Bots' data on this computer. Use them only on the test computer.

```sh
pkill -f offivelle-bots
rm -rf ~/.offivelle ~/"Offivelle Vault" ~/.config/"Offivelle Bots" ~/.config/autostart/offivelle-bots.desktop
```

## Results

| Run | Ubuntu version | Session | Renderer | Safety box before / after | Brain | First screen (s) | First result (s) | Blocked or confused where? |
|---|---|---|---|---|---|---|---|---|
| 1 | | | | | ChatGPT | | | |
| 2 | | | | | Claude | | | |
