# Programs

A program in the Library is a command-line program your bots can run: for example jq, which picks values out of data files, or pandoc, which converts documents. Programs are made by other people, so they run only inside a closed "safety box".

## How a program runs

When a bot wants to use a program, it gives a list of arguments (the words after the program's name). Nothing interprets them as a shell command. The program then runs in the box:

- It can change only the working folder of the bot that runs it, its own data folder, and any folder you picked for it when you installed it. It can read only a folder you picked, if its settings say read-only.
- It cannot see your other files or your logins (SSH keys, Claude and ChatGPT sign-ins, the keys of Offivelle Bots, browser data).
- It has **no internet** unless you allow it in **Internet** under its settings.
- It has a time limit for each run.

The same rules about who may use it, which brains, the activity log and the [kill switch](kill-switch.html) apply to programs as to every other tool.

## Your approval

- **The first time** a bot wants to run a program, you are asked. You see the exact arguments. Press **Approve** for this run, or **Always allow** to let that program run by itself from then on.
- **The file is locked.** Before every run, Offivelle Bots checks the program's file against the fingerprint taken when you installed it. If the file was changed, the program does not run.
- **An update asks again.** When you update a program to a new version, your earlier "Always allow" is dropped and you are asked again.
- **One exception:** if a signed publisher states that a program only reads (jq does), it runs without asking. The install sheet says so: "Its publisher says it only reads, so your bots may run it without asking you." Unsigned programs always ask the first time.

You can change this later under **Settings** on the Installed tab, where each action is Runs on its own, Asks you first, or Off.

## Where it works {#where}

Programs need the safety box.

| Computer | Safety box |
|---|---|
| Mac | Yes (the Mac's built-in sandbox) |
| Ubuntu | Yes, with bubblewrap. If it is missing or blocked, the Library says how to fix it on the Help page |
| Windows | **Not yet.** Programs do not install or run on Windows |

Without a box, the Library shows a note at the top and these items stay off.

## Install a program

1. Open the [Library](library.html) and press the **Programs** tab.
2. Press a program and read the sheet: what it installs, where its files come from, and what it may change. The sheet lists the steps, such as "Uses the ready-made program for this computer, already downloaded and checked against its pinned fingerprint".3. Choose who may use it and which brains. Pick folders if it asks for one.
4. Press **Install**.

To remove it, press **Remove** on the Installed tab.
