# Importing from other apps

Besides ChatGPT and Claude chats, you can bring over what some other AI assistants know about you: Muse, OpenClaw, Hermes and the notes Claude Code keeps on your computer. You see everything first and choose what comes over.

For ChatGPT and Claude exports, see [Importing your ChatGPT and Claude chats](import-chats.html).

## What can be imported

These assistants keep their memory as plain text (Markdown) files. Offivelle Bots reads these:

| File | What it is | Where it goes |
|---|---|---|
| SOUL.md | Personality | Added to a bot's instructions |
| IDENTITY.md | Name | The bot's name, if you tick the box |
| USER.md | About you | Your company brief |
| MEMORY.md | Long-term memory | A note in company memory |
| memory/<day>.md | Daily notes | Notes in the company journal |
| AGENTS.md and TOOLS.md | How the other app worked | One note kept for reference. Starts unticked |

Notes go into company memory under `Memory/From <app>` and `Journal/From <app>`.

## How to bring it in

1. Open Settings → **Company** → **Bring what your other AI knows**.
2. If the app finds an assistant on your computer, it shows a button to **Look inside**. It looks for OpenClaw and Hermes in their usual folders, and for Claude Code's notes.
3. Otherwise, drop an export on the box: the .zip from Muse (Settings → Data controls → Download your Muse data), a Hermes backup, or an OpenClaw workspace folder zipped up.
4. Choose **Whose personality**, tick what you want, and press **Bring over**.

## Claude Code's notes

The app reads only two things from Claude Code's folder: its instructions file, `CLAUDE.md`, and each project's memory notes. It does not list or open the rest of that folder.

## What is left out

- **Keys, passwords and logins.** Files that may hold them are not opened. Anything that looks like a key in a note is taken out.
- **Skills.** They do not come over. Add tools from the Library, where they are checked first. See [Library](library.html).
- **Big or odd files.** A file over 512 KB, or not text, is skipped. The app lists what it left out, and why.
- **Notes about other people**, such as Muse's files on your contacts. They start unticked.
- **Instructions for the other app itself**, and its own reflections. They start unticked.
- Too much at once: the app takes about 600 pieces or 4 MB of text at a time. Bring the rest in a second go.

If the other app used tools you can connect here, such as Telegram or GitHub, the app suggests them. See [Connecting apps](connecting-apps.html).

## Safety

Everything read is treated as outside text. Text that tries to give an agent orders is flagged and starts unticked. Nothing is saved before you press **Bring over**. The import is for you, the owner: invited people and phones cannot use it.
