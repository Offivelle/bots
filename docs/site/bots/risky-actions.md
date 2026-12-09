# Risky actions

Your bots work on their own, but some things they must not do without you. This page says what the app treats as risky, what waits for your OK, what never runs, and how "Always allow" works.

## Three kinds of action

When a bot with the **Full (asks you first)** ability runs a command or uses a tool, the app checks it before it runs. It puts the action in one of four groups:

| Group | What it means | What happens |
|---|---|---|
| Read | Looking at things: reading files, searching, reading the web. | Runs. |
| Everyday | Changing only the bot's own folder: edits, tests, local git commits. | Runs, and is logged. |
| Risky | Leaves the bot's folder or your computer, or the app cannot be sure what it does. | Waits for your OK. |
| Never | Admin rights, system settings, login and key files. | Is refused. The bot is told why. |

Bots with the "Talk & research" or "Workspace" ability cannot run commands at all. See [abilities](abilities.html).

## What counts as risky {#what}

The app waits for you when a command or tool:

- reaches outside your computer, for example `curl`, `ssh`, `gh`, `docker` or `winget`;
- downloads and runs code (`npx`, `npm install`, `pip install`), or publishes something (`npm publish`, `git push`);
- changes how a git project connects to others (`git remote`, `git clone` and similar);
- stops other programs (`kill` and similar);
- runs code that cannot be checked first, such as `python -c "…"`, `eval`, or a hidden `$(…)` command inside another command;
- touches a file or folder outside the bot's own folder;
- is a tool the app does not know.

**Connected apps** work a little differently. Reading runs by itself. Anything that sends, changes or deletes waits for your OK, unless you set that action to run on its own.

The app also marks some requests as **high risk**: deleting files, pushing or publishing code, installing software, sending to people outside, paying or spending money, and scripts that can reach the internet. High-risk requests show the reason on the card. They are never part of "Approve all" on your phone, and they need to be looked at on their own. See [phone approvals](phone-approvals.html).

Other requests that always wait for you: hiring a bot, installing something from the Library, saving a memory ([vault and memory](vault-and-memory.html)), and signing in with a saved login.

## What never runs {#never}

The app refuses these, whatever the bot says:

- commands that need administrator rights or change system settings, such as `sudo`, `launchctl`, `diskutil`, `reg` or `netsh`;
- anything that touches login and key files, such as `.ssh`, `.aws`, `.gnupg`, the AI programs' own sign-in files, `.netrc`, or this app's own `runtime` folder;
- sending a private key, or this app's own access tokens, to an app or a website.

The app writes an alert in your feed when it blocks something.

## What you see and decide {#decide}

A risky action shows a card in **Approvals** with the action, the reason and what the bot said just before. You can:

- **Decline.** You can add a note; the bot is told not to retry.
- **Approve.** It runs once.
- **Always allow.** See below.

If you do not answer for 10 minutes, the request expires as declined. The bot is told you have not answered, and it explains what it needs. More in [approvals](approvals.html).

## Always allow {#always}

"Always allow" approves this action and lets **that one bot** do that one kind of action without asking again.

- For commands, it is saved as a short name, such as `git push` or `pnpm install`. The button says **Always allow "git push"**.
- For connected apps and Library tools, the button says **Always allow** and covers that one action in that one app.
- For a bot's own computer, it means: stop asking before it clicks or types there.
- For a saved login, it means: this bot signs in with it without asking.

It is **not** used after the bot has read something from outside, such as a web page or an email. Then the action asks again. See [prompt injection](prompt-injection.html).

To take it back: open the bot's settings (the pencil on its card). Under **Always allowed:** press the **×** next to the action.

> **Tip:** Do not use "Always allow" for anything that sends messages to customers, deletes things or moves money.

## The flood guard {#flood}

A bot that asks too much is a problem too. The app counts the requests of each bot:

- **5 or more** are waiting at the same time, or
- **more than 10** in the last hour.

Then the app pauses that bot. Its run ends, its background work waits, and you get one alert: "… is paused: they asked for your OK too often." Any new request from the bot is refused quietly, and the bot is told to stop asking.

Look at what it asked (**Their requests** on its card), then press **Resume** on the card. The count then starts again. More in [pause and kill switch](kill-switch.html#held).

## An optional second opinion

**System 1** is a small model on your computer (through [Ollama](ollama.html)). It is off by default. When you turn it on, it can look at everyday commands too, and send a command to you if it thinks it is risky. It can only make the app stricter, never looser. Find it under **Company & CEO** → **System 1**.
