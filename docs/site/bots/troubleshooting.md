# Troubleshooting

What to do when something does not work. Find your problem in the list. If it is not here, see the end of this page.

## Getting started in one minute

1. [Download Offivelle Bots](/download.html) and open it.
2. Pick the AI your team thinks with: ChatGPT, Claude, or a free model on your own computer (with Ollama, or [Offivelle Cluster](offivelle-cluster.html) on a Mac with an Apple chip).
3. Sign in to it inside the app. Offivelle Bots never sees your password.
4. Say what your business does, and give your CEO a first job.
5. Press the "Watch (the bot's name) work" button to see what a bot is doing, step by step, in plain words.

## My AI does not answer {#ai-does-not-answer}

1. Open **Settings → Brains**, pick your AI and press **Test it**. It asks one tiny question and tells you in plain words what is wrong: not signed in, the plan's limit is used up, or the plan does not include the chosen model. It uses a few words of your plan.
2. Follow what it says. For example, sign in again, or pick another model.

If the plan's limit is used up, nothing is broken. It works again when the limit starts over. Your bots' background work waits, and your own messages still go through. See [Claude](claude-plan.html#limits) and [models and limits](models-and-limits.html). You can choose a backup brain under **Company & CEO**.

If the test says it could not be reached, check your internet connection.

## A tool changed and the app does not know it yet {#out-of-step}

Claude Code and Codex are programs made by Anthropic and OpenAI. They update often. Sometimes an update stops accepting something Offivelle Bots passes to it. Then **Settings → Brains** shows a red note:

"Claude Code (or Codex) … has changed in a way this version of Offivelle Bots doesn't know yet", with "What it no longer accepts: …".

Your team's work may fail until the app is updated.

1. Update Offivelle Bots. The app asks to restart when an update is ready; you can also use the tray or menu-bar icon.
2. If it is still red, press **Report this**. See [report a problem](report-a-problem.html).

## The 3D office is slow, or the app opened in the Chat view {#slow-office}

The office is drawn by your computer's graphics card. A virtual machine, a remote desktop or a missing graphics driver has none the app can use, and the office would then move a few pictures a second at best. So on such a computer the app opens in the Chat view, which shows the same team and stays quick.

You can still open the office with the switch in the top bar and **Show the office anyway**.

On a computer with a graphics card the office picks its own graphics level. You can set it yourself in **Settings → World**.

## The Library says this computer has no safety box {#safety-box}

Tools and programs from the Library that run directly on your computer are only started inside a closed box, so they cannot read your logins or change files you did not choose. Where the box is missing, the Library says so at the top and those items stay off. Skills, teams and everything else work as usual.

- **Windows:** there is no safety box for Windows yet. Nothing to set up; it comes in a later version.
- **Ubuntu and other Linux, "not installed":** the box is a small program called bubblewrap. Open Terminal, paste this line and restart Offivelle Bots:

```sh
sudo apt install bubblewrap
```

- **Ubuntu 24.04 and later, "settings stop it from starting":** Ubuntu 24.04 and later do not let the box program (bubblewrap) start unless a rule allows it. Installed from the .deb, Offivelle Bots brings its own rule and the box works by itself. If you run the AppImage or the source code, these lines add a rule for bubblewrap alone (they ask for your password). Paste them into Terminal, then restart Offivelle Bots:

```sh
printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile offivelle-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/offivelle-bwrap
sudo apparmor_parser --replace /etc/apparmor.d/offivelle-bwrap
```

To take the rule away again:

```sh
sudo apparmor_parser --remove /etc/apparmor.d/offivelle-bwrap
sudo rm /etc/apparmor.d/offivelle-bwrap
```

## Windows says "unknown publisher" {#windows-publisher}

The installer is not signed with a paid certificate yet. If you downloaded it from offivelle.com, choose **More info**, then **Run anyway**. The code is open, and each release lists the file's fingerprint so you can check it. See [install on Windows](install-windows.html).

## The AppImage does not open on Ubuntu {#appimage}

Use the .deb instead: it is the recommended download for Ubuntu. To run the AppImage anyway, first open Terminal and run:

```sh
sudo apt install libfuse2t64
```

See [install on Ubuntu](install-ubuntu.html).

## A bot seems stuck {#stuck}

Open its Screen. If the bot keeps repeating a step, the last steps failed, or nothing has happened for some minutes, a card says "… may be stuck". It offers two choices: **Stop**, or **Let it carry on**. Stopping never loses its files, and the changes a job made to files can be undone from its receipt. After you stop it, tell it what to do differently.

## A bot asks me for an OK too often {#asks-too-often}

On a request, **Always allow** lets that one kind of action run by itself for that bot. You can take it back in the bot's settings. Reading never asks; sending, paying, publishing and deleting do.

If a bot asks too many times, the app pauses it: see [the flood guard](risky-actions.html#flood) and [resuming a paused bot](kill-switch.html#held).

## Letting a bot sign in to a website without seeing your password {#passwords}

In **Settings → Passwords**, save a website login once and choose which bots may use it. When such a bot needs to sign in, it asks, and you say yes (or "Always allow" for that bot). Offivelle Bots then types the username and password into the page itself, in the bot's own computer, and only on that login's own website: a lookalike address or another site gets nothing. The bot only learns that it worked; anything a page shows back of the login is hidden from it.

The passwords are encrypted on your computer. The key is kept by your system's own safe (the Mac's Keychain, Windows' protected storage, the Linux keyring), not next to them. A bot needs a computer of its own for this: you switch it on in the bot's settings, and it needs Docker installed (on a Mac, Docker or Apple's container tool). See [saved logins](saved-logins.html) and [bot computers](bot-computers.html).

## Connecting apps through Composio: whose account is it? {#composio}

Yours. Every person who uses Offivelle Bots makes their own free account at [dashboard.composio.dev](https://dashboard.composio.dev) (no card needed), copies their key from Settings → Sessions & API Key there (it starts with `ck_`), and pastes it into **Apps & connectors → Composio**. Offivelle has no Composio account of its own and does not run one for you: the key stays on your computer, your bots never see it, and the sign-ins to your apps sit in your own Composio account, where you can remove them at any time.

Composio is optional. Email, Telegram, Shopify and the Library's tools work without it; Composio adds one-click sign-in for hundreds of other apps (Gmail, Slack, Google Sheets…). Its free plan has a monthly limit on actions; Composio's own pricing page has the current numbers. See [Composio](composio.html).

## "Your company's data can't be opened" {#data-cant-open}

The file that holds your company is damaged. The app offers the newest backup. Nothing is deleted. See [backups](backups.html#damaged).

## "Offivelle Bots is already open" {#already-open}

Only one copy of the app can run a company's data at a time, so nothing gets mixed up. If you see this message, another copy is open (also look in the menu bar or tray, and for a copy that was closed but is still running). Close it, then open the app again. If you open the app a second time, the first window simply comes to the front.

Right after a restart, the app waits a few seconds and tries again by itself before it shows this.

## "Other programs keep taking the ports it needs" {#ports}

The app uses two local network ports. If another program holds them, the app moves to the next free pair by itself and opens your company there. If it fails several times in a row, it says "couldn't start". Restart the computer and try again, or close the program that uses them.

## "Offivelle Bots stopped unexpectedly"

If the background part stops several times in a row, the app shows this message with **Open the log**. The log is also in **Help → Show the Log**. Send it with a report if you can: [report a problem](report-a-problem.html). Tokens and keys are removed from the log as it is written.

## Where is my data? {#data}

On your computer, in the folder `.offivelle` in your home folder, and your company's memory in a folder of plain notes called "Offivelle Vault", which you can open with any editor. **Settings → Your data** makes a backup, goes back to one, and exports a team as one file. See [your data](your-data.html).

## Removing Offivelle Bots

Quit the app and remove it like any other app. Your data folder stays until you delete it yourself, so nothing is lost by accident.

## Still not working? {#still}

In the app, **Help → Report a Problem or Send an Idea…** sends what you write and, only if you leave the box ticked, technical details with keys, emails and paths taken out. You see exactly what is sent first, and nothing is sent until you press **Send**. See [report a problem](report-a-problem.html).
