# Abilities

Abilities say what a bot may do on its own. This page shows the three levels, where to set them, and the Hands panel that shows everything your team can do.

![The Hands window](/docs/img/hands-panel.webp)

## The three levels

Each bot has one level. You can change it at any time.

| Level | What the bot may do |
|---|---|
| **Talk & research** | Read files and search the web. Changes nothing. |
| **Workspace** | Also writes files, only inside its own folder. |
| **Full (asks you first)** | Also runs commands in its folder (tests, git commits and so on). Anything risky waits for your approval. |

A new bot starts with **Talk & research** unless it was hired with another level.

### How the levels are kept

- The level is enforced by the app and by the AI's own sandbox (a locked area where the AI may run), not just by asking the bot nicely.
- With **Full**, a command does not simply run. Each command is checked against the app's rules first. Risky ones come to you as an approval. See [Approvals](approvals.html) and [Risky actions](risky-actions.html).
- You can tell the app to always allow one kind of action for one bot (for example `pnpm install`). It is listed under **Always allowed** in the bot's card. Press the **×** to ask again.

## Where to set it

1. Click the bot, then the pencil to edit it.
2. Open **What they can do**.
3. Choose **Abilities**: Talk & research, Workspace or Full (asks you first). A line under it explains the level.
4. In the same section you choose where the bot works (see [Projects and git](projects-and-git.html)), its apps (see [Connecting apps](connecting-apps.html)), and whether it has a computer of its own (see [A bot's own computer](bot-computers.html)).

The changes are saved at once.

## The Hands panel

**Hands** shows what your whole team can do. Open it with the hand icon at the top of the window.

Each hand is a card with a short description, how risky it is, and a state:

- **Ready**: it works now.
- **One step**: it works after one step, and the card has a button for it.
- **Not on this computer**: this computer cannot run it.
- **Coming**: not built yet.

Risk marks on a card: **Only looks**, **Changes things**, **Talks to people — asks you first**, **Money — always asks you**.

Hands are grouped: On the web, Seeing and reading, Doing the work, Thinking and memory, Voice, Making things, People, Money. For example, **Browse** and **Search** are on the web; **Build** (write code, run it, test it) needs the Workspace or Full level; **Remember** is company memory.

Each hand works through something you already have: your AI brain, an app you connected, or a free model on this computer.

> **Note:** Some hands are marked **Coming**, for example **Use the computer** (click and type in other apps), **Call & text customers**, and private search for local bots. They are not available yet.

## What the bot cannot do whatever its level

- It cannot see your passwords. See [Saved logins](saved-logins.html).
- It cannot spend money without asking you. See [Spending limits](spending-limits.html).
- You can stop everything at once with the kill switch. See [Kill switch](kill-switch.html).
