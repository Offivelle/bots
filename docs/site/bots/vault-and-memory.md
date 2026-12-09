# The vault and company memory

Your company's memory is a folder of plain notes on your computer, called the vault. Your bots write to it as they work and read from it before they start. You can read it in the app or open it in Obsidian.

![The Company memory window](/docs/img/company-memory.webp)

## What the vault is

The vault is an ordinary folder of Markdown files (text files with simple formatting). It is an **Obsidian** vault, so the free note app [Obsidian](https://obsidian.md) can open it. You do not need Obsidian to use it: open **Company memory** in the app (the vault icon in the top bar) to read it there.

The app is the only one that writes to the vault. It does not overwrite your edits. If you change a note and the app has something new to add, it writes a separate "(update)" note. A note you have open and just touched is left alone for a minute.

## What is in it {#folders}

| Folder | What you find |
|---|---|
| `Journal/` | One note per day: finished tasks, hires, decisions. |
| `Deliverables/` | Every finished task, by department, with the text files the bot made. |
| `Memory/` | Things bots asked to remember and you approved. |
| `Agents/` | A profile of each bot. |
| `Inbox/` | Drop notes here for your CEO to read. |

There is also a small `Offivelle.base` file, which gives Obsidian tables for deliverables, memories, the team and memory tidy-ups, and a `README.md`.

## Where it is {#where}

- **Mac, Windows, Ubuntu (the packaged app):** a folder called "Offivelle Vault" in your home folder.
- **Run from source:** the same name in your Documents folder.
- **Another project:** "Offivelle Vault – company – project", beside the first one.

The place is chosen once and then remembered, so it never moves by itself. The path is shown at the top of the Company memory window.

The vault has its own history (git). Each batch of notes is saved as a version. Backups of the company do not include the vault, because of this. See [backups](backups.html).

> **Note:** The app refuses to write into a folder that is another of your Obsidian vaults. It only writes to its own.

## Open it in Obsidian {#obsidian}

1. Install Obsidian.
2. In the app, press the vault icon in the top bar to open **Company memory**.
3. Press **Open in Obsidian**. Obsidian opens the vault.

Or, in Obsidian, choose "Open folder as vault" and pick the Offivelle Vault folder.

## How memory works for the bots {#remember}

Bots that can reach the vault have three tools:

- **recall** searches it: approved memories, past deliverables and the journal. Bots use it before work that may have been done before.
- **read note** reads one note in full.
- **remember** asks to keep something: a fact, a decision, a preference, a lesson.

A "remember" is a **request**. It appears in your [approvals](approvals.html) as "Remember: …" with the title and the text. Only after you approve does it become a note in `Memory/`, and then every bot can recall it. You can decline it.

Notes that came from outside content (for example an automation that read emails) are marked, and bots read them as information only. See [prompt injection](prompt-injection.html).

## Tidy up memory every night {#tidy}

In the Company memory window you find **Tidy up now** and **every night**.

- **Tidy up now:** your CEO reads today's journal and deliverables, proposes memories (you approve each) and writes a short report in the vault.
- **every night:** does the same once a night, between 2 and 5 am. It is one CEO turn a night. It is off until you tick it.

## Good to know

- The vault can be switched off. Then the window says "The Offivelle Bots vault is off." and bots do not have the memory tools.
- To add your own knowledge, write a note in `Memory/` or drop one in `Inbox/`.
- Do not put secrets in notes. Bots read them.
