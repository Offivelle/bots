# Your data

Everything your company has, its messages, files, memory and settings, is on your computer. This page shows where, what leaves it, and how to move to a new computer.

## Where everything is {#where}

**The data folder.** The app keeps its data in a folder called `.offivelle` in your home folder:

- Mac: `/Users/<you>/.offivelle`
- Windows: `C:\Users\<you>\.offivelle`
- Ubuntu: `/home/<you>/.offivelle`

On Mac, a folder whose name starts with a dot is hidden in Finder. Press ⌘ + Shift + . to show it. Before version 0.2.0 the folder was called `.my-world`. The app moves it by itself and leaves a link under the old name.

In it:

| What | Where |
|---|---|
| Your company's record: the team, every conversation, tasks, approvals | `world.db` |
| Daily backups | `backups/` ([backups](backups.html)) |
| Each bot's own working folder | `workspaces/` |
| Approved automations | `automations/` |
| Sign-ins and keys: access keys, saved logins, connected apps' keys | `runtime/` |
| Models you downloaded | `models/` |

Keep the `runtime` folder to yourself. It holds the keys that sign in to your company, and the app keeps it readable by you only.

**The vault.** Your company memory is a separate folder of plain notes. It is called "Offivelle Vault". For the packaged app it is in your home folder; if you run the app from source it is in Documents. See [vault and memory](vault-and-memory.html).

**Other projects.** If you use several projects ([companies and projects](companies-and-projects.html)), each project is a full copy of this: its own data folder in `.offivelle/worlds/<id>`, and its own vault named "Offivelle Vault – company – project". The first project keeps the usual folder.

**The log.** A log file for support is written by the app. Open it with **Help → Show the Log**. Sign-in tokens and keys are removed from it as it is written.

## What leaves your computer {#leaves}

Only these things:

- **What your AI brain needs.** ChatGPT and Claude receive your bots' prompts, like any use of those services. A local model sends nothing.
- **What you connect yourself.** Email, calendar, Telegram, [Composio](composio.html) and other apps you link. Your bots talk to them when you let them.
- **Update checks.** The app downloads the list of local models and checks for new versions of itself, and of Claude Code and Codex.
- **Phone notifications, only if you turn them on.** They travel through Apple's or Google's push service, encrypted for your phone.
- **Anonymous counts, only if you say yes.** See [usage and crash reports](usage-and-crash-reports.html).
- **Problem reports, only when you press Send.** See [report a problem](report-a-problem.html).

The app never sees the passwords for ChatGPT or Claude. You sign in to those programs yourself. See [privacy on the website](/privacy.html) for the full text.

## Moving to a new computer {#move}

There are two ways.

**Your team only.** Settings → Your data → **Export a team as one file** saves the people, roles and standing instructions. It does not hold keys, conversations, files or memory. Someone opens it in their Library with "Open a team file".

**The whole company.** The command-line tool can pack everything into one encrypted file: history, bot folders, approved automations and the vault. See [the command line](cli.html).

1. On the old computer, run `offivelle export`. Choose a password of at least 8 characters. Keep it: without it the file cannot be opened.
2. Copy the `.mwx` file to the new computer.
3. Install Offivelle Bots there but do not start your company yet. Close the app.
4. Run `offivelle import <file>` and give the password. What was there before is kept aside.
5. Open the app. Sign in to ChatGPT or Claude again.

What does not travel:

- Your ChatGPT and Claude sign-ins. Sign in again.
- This app's own access tokens. Each install has its own.
- Connector keys, unless you export with `--with-keys`. If Telegram is linked, disconnect it on one of the two computers.
- Saved website logins. Add them again in Settings → Passwords.

> **Note:** There is no button for the whole-company export in the app yet. If you are not comfortable with a terminal, ask someone to do it with you.

## Removing everything

Quit the app and remove it as usual. Your data folder and vault stay until you delete them yourself. To erase everything, delete `.offivelle` and the Offivelle Vault folder.
