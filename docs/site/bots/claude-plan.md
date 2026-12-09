# Claude

Your bots can think with your own Claude plan. This page shows how to connect it, and what the app does when your plan's usage limits are reached.

## What you need

- A paid Claude plan: Pro or Max, on claude.ai.
- An internet connection.

Offivelle Bots uses **your plan**, so there is nothing extra to pay. It never sees your login.

## Connect Claude

Claude works through **Claude Code**, Anthropic's own program that runs on your computer. Offivelle Bots does not ship it inside the app.

1. Open **Settings → Brains** and click the **Claude** card.
2. If Claude Code is not on your computer, the app asks first. It says it will install Claude Code with Anthropic's own installer (`claude.ai/install.sh` on Mac and Ubuntu, `claude.ai/install.ps1` on Windows). It goes in your user folder and keeps itself up to date. Press **Install Claude Code** to agree.
3. The app saves the installer first and runs it only when all of it arrived. If what arrived is not an installer (for example a Wi-Fi sign-in page), the app stops and tells you to check the internet connection.
4. Press **Sign in to Claude**. Your browser opens claude.ai. Sign in with your Claude account.
5. If the page shows a code, paste it in the box in the app and press Enter. On Windows the sign-in opens in a window of its own: paste the code there.
6. The card then says **Signed in to Claude** and names your plan. This screen continues by itself.
7. Press **Test it** to ask one tiny question.

> **Important:** Sign in with your **Claude subscription** on claude.ai. A Console (API) account is a different thing: it bills by use. If Claude Code is signed in with a Console account, the app says so and asks you to sign in with your subscription instead. The Claude card counts as ready only for a claude.ai sign-in.

## Plan limits {#limits}

Your Claude plan has usage limits, set by Anthropic. They work in windows of time (for example a five-hour window). Your bots' work counts toward them, together with anything else you do in Claude.

The app protects you from extra bills and keeps room for you:

- When the five-hour window is 90% used, background work (tasks and updates your bots start on their own) waits. The last part is kept for you.
- When your plan's included use is spent and Claude would bill extra usage, background work waits too, so it does not add to your bill.
- When the limit is fully reached, background work waits until it resets.
- The app tells you once, in the chat: "Tasks and updates wait: …" with the time they continue.
- **Your own messages still go through.** They are not held at the 90% mark.

### Choose a backup brain

You can let bots keep working on another brain until Claude resets.

1. Open the company name at the top-left, or **Settings → Company → Company & CEO**. (The company name opens a project list in the Mac app: use **Edit company & CEO** there.)
2. Find **When your Claude plan's limit is reached**.
3. Choose one:
   - **Wait for the reset** (the default).
   - **Switch to Codex (your ChatGPT plan)**
   - **Switch to a local model (free, on this Mac)**
4. Press **Save**.

With a backup brain on, bots whose brain is Claude move to it while Claude is limited. If the limit hits in the middle of a turn, the app finishes that turn on the backup brain and tells you in the chat. They go back to Claude when it resets. The backup brain needs to be ready: set it up in Settings → Brains first.

## The Claude Code version

A bot's edit card shows the Claude Code version, with an **Update** button when a newer one is out. Claude Code also keeps itself up to date.

## Troubleshooting

- The sign-in does not finish: press **Open the sign-in window again** (Windows), or try **Sign in to Claude** again.
- Claude changed in a way the app does not know yet: the card says so, with a **Report this** button.
- More help: [Troubleshooting](troubleshooting.html).
