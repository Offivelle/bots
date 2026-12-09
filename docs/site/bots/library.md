# The Library

The Library is where you add things to your team: ready-made companies, looks for your office, and tools, skills, programs and apps for your bots. Every item is checked first. Nothing installs until you have seen what it will do and said yes.

![The Library](/docs/img/library-panel.webp)

Open it with the **Library** button in the top bar.

## What you can add

| Kind | What it is |
|---|---|
| Company templates | A ready-made team: departments, people, automations and memories |
| Art packs | Looks for your people and objects for your rooms |
| Tools for agents | Small servers your bots call: files, search, databases, diagrams |
| [Skills](skills.html) | Know-how your bots follow when a task fits |
| [Programs](programs.html) | Programs your bots run: for example reading data files or converting documents |
| [Apps](installed-apps.html) | Full apps with their own window: a whiteboard, tables, automations |

The **Browse** tab has a tab for each kind, a category filter and a search box ("Search the Library"). The **Installed** tab shows what you have.

If a kind has nothing yet, the window says "coming soon".

## How an item is checked

Each card shows who made it, its license, and a trust label:

- **Official**: signed by Offivelle Bots.
- **Trusted publisher**: signed by a publisher you chose to trust.
- **Not verified**: not signed, or signed by someone you have not chosen to trust. Nobody vouches that it is what its author published.

An item whose signature does not match is refused: it was changed after it was signed.

Every item is pinned to one exact version. What was checked is exactly what installs. It never updates by itself.

## Install something

1. Press a card, or paste a GitHub link in "Paste a GitHub link to check it" and press **Check**. You can also press **Open a team file** for a whole team saved in one file.
2. Read the sheet **Before you install**:
   - **Look closely** lists anything that needs care, or says "Nothing needs a closer look."
   - **Who made it**, **License**, **Exact version** and **Size**.
   - **Runs while installing**: whether any scripts run. Usually: nothing.
   - **What it may do** and **What installing does**, step by step.
   - **Read before installing**: for a skill, the full words your bots will follow.
3. Under **Your settings**, choose who may use it, which brains, what it may do on its own, and the internet switch. For tools, skills, programs and apps these are the same choices as in [Connecting apps](connecting-apps.html#settings): **Everyone** or **Only some** (departments or people), **Which brains**, and Runs on its own, Asks you first, or Off for each action.
4. Press **Install**.

Anything that came from a link starts with **nobody** allowed to use it. You pick the departments or people, now or later.

## Bots can ask for things

The CEO and other bots that manage the team can look through the Library for you. They have a tool called `library` to see what is there and a tool called `find_skills` to search the public skills directory (skills.sh). They can then ask you to install something.

The request comes to [Approvals](approvals.html) as "Install … for …". Offivelle Bots has already checked the item, and you see the same sheet. You can approve and install, or decline. Nothing installs without you. Things from skills.sh were written by strangers: the CEO is told to prefer the maker itself and items many people use, and you read the whole skill before anyone gets it.

## Look after what is installed

On the **Installed** tab each item has:

- **Settings**: change who may use it and what it may do.
- **Check**: tests that it still works. The result says Works or Not working.
- **Update to …**: shows what changed (new permissions, files) before you accept.
- **Remove**: deletes its files. Afterwards the window lists what was kept on purpose, such as people a template hired.

If an installed tool changes what it says it does, it is **paused**. You read what changed and press **I read it — accept the changes**. Newly added actions start off.

## Where there is no safety box

Programs and tools that run directly on your computer need a "safety box" to run in. Mac and Ubuntu (with bubblewrap) have one. **Windows has no safety box for programs yet**, so these items stay off there. The Library shows a note at the top, and everything else works as usual. See [Programs](programs.html).

For the file format of Library items, see [Library format](library-format.html).
