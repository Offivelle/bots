# ChatGPT

Your bots can think with your own ChatGPT plan. This page shows how to connect it, what the app downloads, and what happens at your plan's limits.

## What you need

- A paid ChatGPT plan: Plus, Pro or Business.
- An internet connection. The first time, the app downloads a small program.

Offivelle Bots uses **your plan**, so there is nothing extra to pay. It never sees your password.

## Connect ChatGPT

ChatGPT works through a free program from OpenAI called **Codex** (OpenAI's coding agent, which runs on your computer). Offivelle Bots does not ship Codex inside the app. It downloads it only when you ask.

1. Open **Settings → Brains** and click the **ChatGPT** card.
2. Press **Get it (about 130 MB)**. This is your OK to download Codex. The app downloads OpenAI's release, checks it against its published checksum, and unpacks it into the app's own folder. If the check fails, the download is thrown away.
3. Press **Sign in with ChatGPT**. The app shows a link and a one-time code.
4. Press **Open the ChatGPT sign-in page**, sign in on chatgpt.com, and enter the code there. The code works for 15 minutes.
5. When you finish, the card says **Connected to your ChatGPT plan.**
6. Press **Test it** to ask one tiny question. See [Choosing an AI](choosing-an-ai.html#where-to-set-it-up).

If you already have Codex installed on your computer, the app finds it and skips the download.

## API-key sign-ins are not used {#api-key-sign-ins}

If Codex on your computer is signed in with an **API key** (a key you pay for by use) and not with ChatGPT, the app says: "Codex is signed in with an API key. Offivelle Bots only uses your ChatGPT plan." A bot on that sign-in stops with a message asking you to sign in with ChatGPT. Press **Sign in with ChatGPT** again.

Paying per use with an API key is a separate, optional choice that you switch on yourself. See [Models and limits](models-and-limits.html#api-key).

## Updates of Codex

Each version of Offivelle Bots is checked with one version of Codex. When a new Offivelle Bots comes with a newer Codex, the ChatGPT card shows a note and an **Update it** button. You stay signed in.

You also see the Codex version in a bot's edit card, in the **Brain** section. When a newer version exists, an **Update** button appears. It only updates a Codex that was installed with npm (a developer tool). A Codex the app installed itself is updated with **Update it** on the ChatGPT card.

If Codex changes in a way this version of Offivelle Bots does not know yet, the card says so, with a **Report this** button. Your team's work may fail until the app is updated.

## Plan limits {#plan-limits}

Your ChatGPT plan has usage limits, set by OpenAI. After each run the app reads how much of your plan is used and shows it in the plan meter.

- The app does not use a backup brain for ChatGPT. When your plan is full, Codex stops the work. Wait until the limit resets, or move some bots to another brain. See [Choosing an AI](choosing-an-ai.html#mix-brains).
- A backup brain exists for Claude only. See [Claude](claude-plan.html#limits).

## Troubleshooting

- **"ChatGPT is not connected yet"**: open Settings → Brains and sign in again.
- The sign-in page does not open: copy the code, and open the link by hand.
- Something else is wrong: see [Troubleshooting](troubleshooting.html).
