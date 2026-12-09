# A bot's own computer

A bot can have a computer of its own: a small, separate machine with a web browser, for websites that need clicking and typing. Nothing of yours is in it: no files and no logins. This page shows how to switch it on, what it needs, and how you stay in control.

## What it is

- A small Linux machine (a "container": a sealed box that runs on your computer) with a screen and one real web browser.
- It is separate from your computer. Your files, your passwords and your own browser are not inside it.
- The bot drives the browser with a fixed set of actions: open a page, go back, look at the page, find something, take a picture of the screen, wait, hover, switch tabs, click, type, press a key, fill in a form, choose an option, drag, and answer a dialog.
- You can **watch its screen live** and **take it over**.
- It starts when the bot first needs it, and stops by itself when nobody has used or watched it for 15 minutes.
- The browser remembers what it saw and saved (for example a sign-in you made there). This is kept in the app's folder for that bot.

## What it needs

A container program that is already on your computer and running. The app looks for these, in this order:

1. **Apple's container tool.** It is free. Offivelle Bots can install it for you: the Library offers **Install Apple's container tool**, and macOS asks for your Mac password once. It needs a Mac with Apple silicon and macOS 26 or later.
2. **Docker**, if you already use it. It has to be running.
3. **Podman**, if you already use it. It has to be running.

Offivelle Bots never installs Docker or Podman, and never starts them. If none answers, bots have no computer and the screen says why.

The first time, the app builds the machine. It downloads a small Linux system and a browser, and takes about five minutes. After that it starts faster.

Each computer may use up to 2 GB of memory and 2 processor cores. At most **two** bots can use their computers at the same time. If a third needs one, the one nobody used for the longest is shut down. If both are busy, the bot is told to try again later.

## Switch it on

1. Click the bot, then the pencil to edit it.
2. Open **What they can do**.
3. Tick **A computer of its own**.
4. If you see a message in red, the container program is missing. Install or start one, as above.

## Ask me first

Under it you will see **Ask me before it opens pages, clicks or types there**.

- **Off** (the plain "box"): the bot may look, open pages, click and type without asking.
- **On** ("box-ask"): looking is free. Opening a page, clicking and typing wait for your OK. See [Approvals](approvals.html).

Keep it on once you have signed in to something in its computer. A sign-in of yours may be saved there, and a web address can carry things out.

## Watch it, take it over

Open the bot's **Screen** to see its computer.

- **Start it now** starts the machine without waiting for the bot.
- **You are watching. The bot is not paused by this.** You see its screen.
- **Take over** gives you the mouse and keyboard, for example to sign in somewhere. The bot can look but not open pages, click or type while you are in control. Taking over also switches **Ask me first** on, so afterwards the bot asks you before it opens pages, clicks or types.
- **Give it back** returns control to the bot.
- **Switch it off** stops the machine.

You can watch the screen only on the computer Offivelle Bots runs on.

## Passwords and saved logins

The bot does not see your passwords. If you save a login (see [Saved logins](saved-logins.html)), the app types it into the page itself, and asks you the first time for each bot and login. Nothing the bot types, and no address it opens, may carry a key, a saved login or an app token to a website. The app blocks that.

## The real computer

Letting a bot click and type in the apps on your own computer ("Use the computer" in Hands) is **not available yet**. It is shown as Coming. Only the separate machine above works today.

The kill switch stops the bot's computer actions too. See [Kill switch](kill-switch.html).
