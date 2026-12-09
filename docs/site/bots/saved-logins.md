# Saved logins

You can save a website login once, in Settings → Passwords, and choose which bots may use it. A bot can then sign in to that site without ever seeing your password.

This page is about saving and removing logins. To see how a bot uses one, read [Signing in safely](signing-in-safely.html).

## Before you start

Only a bot with its own computer can use a saved login, because the sign-in happens in that computer's web browser. If no bot has one yet, the "Save a login" box tells you: switch one on in the bot's settings first. See [Bot computers](bot-computers.html).

## Save a login

1. Open Settings (⌘ and the comma key on a Mac, Ctrl and the comma key on Windows and Ubuntu, or the gear in the top bar) and choose **Passwords**.
2. Under **Save a login**, fill in:
  - **Website**: for example `https://example.com`. You can paste any page of the site. The app keeps only the site's own address, in lower case, without `www.` and without the rest of the path.
  - **Username or email**.
  - **Password**. It is never shown again.
  - **Name (optional)**: for example "Shop admin". If you leave it empty, the site's name is used.
  - **Who may use it**: tick the bots that may sign in with this login.
3. Press **Save**.

A few rules:

- The website must start with `https://`. The only exception is a site on your own computer (`localhost` or `127.0.0.1`), which may use `http://`.
- A password can be up to 1000 characters, a username up to 300.
- **Save** stays grey until the website and the password are filled in, and while the saved logins are locked (see below).

## What the list shows

Each saved login shows its name, the first two letters of the username (so you can tell two logins apart), the site, and which bots may use it. The username and password themselves are never shown, here or to any bot.

You can change two things later:

- **Who may use it**: choose "Change who may use it…" on the login. You can pick **Every bot with a computer**, or tick and untick single bots. If you take a bot away, that bot also loses any "Always allow" you gave it for this login.
- **Remove**: the app asks you to confirm. After that, bots can no longer sign in with it.

You cannot edit a saved password. To change it, remove the login and save it again.

## How it is kept

- Each password and each username is encrypted on its own, with AES-256-GCM. A saved value is tied to its own login, site and field, so if someone copies it into another login or moves it to another site in the file, it no longer opens.
- The file holds only the encrypted values. The site, the name and the list of bots are written in plain text next to them.
- The key that opens the values is not stored next to them. In the desktop app, your system's own safe keeps it: the Keychain on a Mac, Windows' protected storage, or the secret service (the keyring) on Linux. The app hands it to its helper program when it starts. It is not a setting or a file a bot could read.
- Values leave the safe in one case only: the app itself types them into a page for a bot (see [Signing in safely](signing-in-safely.html)).

## Warnings you may see

**"This computer has no system safe for the key, so it is kept in a file only your user can read. That is weaker: use the desktop app where you can."** This happens on a Linux computer without a keyring, and when the app is run from its source code instead of the desktop app. The logins are still encrypted, but the key sits in a file next to them, readable only by your user account. Anyone who can read your files as you could open them.

**"The saved logins are locked. Open Offivelle Bots on this computer to use them."** The key has not reached the app. Open the desktop app on the computer where your logins were saved. While they are locked you cannot save a login, and bots cannot use one.

> **Tip:** Save logins for accounts that are only for your bots, for example a shop admin with limited rights, and not your main personal account.

## Related pages

- [Signing in safely](signing-in-safely.html)
- [Bot computers](bot-computers.html)
- [Settings](settings.html)
