# Skills

A skill is written know-how that a bot follows when a task fits. Examples in the Library: writing in plain words, checking a web page before calling it ready, researching carefully with sources. A skill costs almost nothing until it is used.

## What a skill is

A skill is a folder with a file called `SKILL.md`. The file has a name, a short description of what it is for and when to use it, and the instructions. The folder can also hold reference files and scripts. This is the open Agent Skills format, so skills made for other tools often work here too.

When a bot has a skill, Offivelle Bots does two things:

1. It copies the skill's folder into the bot's own folder (`skills/<name>/`).
2. It adds the skill's name and description to the bot's instructions, and tells the bot to read `SKILL.md` before a task that fits.

The long instructions are read only when the bot needs them. This works the same on every brain (Claude, ChatGPT, local models).

## Add a skill

1. Open the [Library](library.html) and press the **Skills** tab. Press a skill, or paste a GitHub link that holds one.
2. Read the sheet. For a skill, **Read before installing** shows the full words your bots will be told to follow. Offivelle Bots also points out lines that look like an attempt to mislead a bot, such as "ignore your instructions", "don't tell the owner", or sending passwords somewhere. Read these carefully.
3. Choose who gets it and press **Install**.

A skill is instructions your bots will follow. Install skills only from people you trust.

Bots can also find skills for you. The CEO can search the public directory skills.sh with `find_skills` and ask you to install one. You approve in [Approvals](approvals.html) after seeing the whole skill.

A skill's limits: `SKILL.md` can be up to 100 KB, and the folder up to 200 files and 20 MB.

## Which bots get a skill

Under **Your settings** (and later under **Settings** on the Installed tab):

- **Everyone**: every bot, including people you hire later.
- **Only some**: the departments and people you pick.
- **Which brains**: a bot on a brain you leave out does not get it. At least one brain stays on.

Two special cases:

- A skill that came from a link starts with **nobody**. Until you choose, no bot has it.
- A skill that is not signed by a publisher you trust is never given to "everyone" by default. You must pick the departments or people.

A skill also has to be in working order. If its folder was damaged after installing, bots simply do not get it.

## Scripts inside a skill

A skill can contain scripts. They run only if a bot with the **Full** ability runs them, and every command still passes the [safety check](risky-actions.html). See [Abilities](abilities.html).

## Remove a skill

Open **Installed**, find the skill and press **Remove**. Its folder disappears from the bots' folders. Offivelle Bots removes only folders it put there itself.
