# Fresh-Windows test

**Goal:** a person who has never used Offivelle Bots installs it on Windows and gets their first
finished work in a few minutes, without opening a command window. Run it on a Windows 11 computer
(or virtual machine) that has never run Offivelle Bots. About 20 minutes per run; one run per
brain: ChatGPT and Claude.

The automatic tests already cover: the app's own tests on Windows, building the installer, and
starting the installed app once. What only a person can check is below.

## 1. Before you start: what this PC has

Open **PowerShell** only for this step, paste these lines, and copy the answers into the results
table:

```powershell
(Get-ComputerInfo).OsName; $env:PROCESSOR_ARCHITECTURE
Get-Command claude, codex, ollama, node, git -ErrorAction SilentlyContinue | Select-Object Name, Source
Test-Path "$HOME\.offivelle"
(Get-CimInstance Win32_VideoController).Name
```

- The last line names the graphics card. **"Microsoft Basic Display Adapter"** (usual in a virtual
  machine) means there is none the app can use: the app should then open in the **Chat view**.
  Write down which one you have.

## 2. Get the app onto the PC

Download `Offivelle-Bots-<version>-x64-setup.exe` in the browser (from the test run's links or
the website), so Windows treats it as a download. A USB stick hides the warnings real people see.

## 3. The run (start a stopwatch on your phone)

| # | Do this | Write down |
|---|---|---|
| 1 | Open the installer. Windows shows **"Windows protected your PC"** (the installer is not signed yet): **More info → Run anyway**. | The exact words of the warning. How many clicks to get past it? |
| 2 | The app installs and opens by itself. **Start the stopwatch.** | Did it ask for an administrator password? (It should not.) |
| 3 | The first screen appears. | Time. Chat view or 3D office? Does that match step 1? |
| 4 | **Choose a brain**: | Time when signed in |
| | **ChatGPT**: press it; a code appears; sign in with ChatGPT in the browser. | |
| | **Claude**: Install Claude Code, then Sign in. **A black window opens** for the sign-in and the browser opens claude.ai; the app's screen says what to do and continues by itself when you are signed in. | Did the app notice by itself? How long after? Did any other window flash up? |
| 5 | Press **Test it** for the brain. | What it says |
| 6 | About you: type a business name and one line about it. | |
| 7 | Pick a starter job. Wait until it shows **done**. **Stop the stopwatch.** | **Time to first result** |
| 8 | Open the bot's Screen while it works. | Do steps appear in plain words? Does any black window flash up while it works? |

**Also note:** every error message (take a screenshot), every moment you were not sure what to
press, every black window that appeared and went away.

## 4. Things that are different on Windows (5 minutes)

- **Stop:** give a longer job, then press **Stop** on the bot. Open Task Manager → Details: no
  `claude.exe`, `codex.exe` or extra `node.exe` of that job should be left after a few seconds.
- **Library:** open it. A note at the top should say that Windows has no safety box yet and what
  stays off. Installing a **skill** should still work.
- **Menu:** press Alt. File has Settings and Quit; Help has About.
- **Tray:** close the window. The app stays in the tray (bottom right); bots keep working. Quit
  from the tray icon.
- **Open at login:** in Settings switch on **Open at login**, sign out of Windows and in again:
  the app should be in the tray.
- **Paths:** ask a bot to save a file, then open it from its receipt. Ask a bot to read a file
  outside its folder (for example `C:\Windows\win.ini`): it should **ask you first**.
- **Uninstall:** Settings → Apps → Offivelle Bots → Uninstall. Your data folder (`.offivelle` in your
  user folder) should still be there afterwards.

## 5. Reset between runs (test PC only)

These lines **delete** Offivelle Bots' data on this PC. Use them only on the test PC.

```powershell
Stop-Process -Name "Offivelle Bots" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$HOME\.offivelle", "$HOME\Offivelle Vault", "$env:APPDATA\Offivelle Bots" -ErrorAction SilentlyContinue
```

## Results

| Run | Windows version | Graphics card | Brain | First screen (s) | Signed in (s) | First result (s) | Blocked or confused where? |
|---|---|---|---|---|---|---|---|
| 1 | | | ChatGPT | | | | |
| 2 | | | Claude | | | | |
