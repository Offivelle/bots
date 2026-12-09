# Backups

Offivelle Bots makes a copy of your company every day. This page says what a backup holds, where it is, and how to go back to one, also when your company's data cannot be opened.

## What is saved {#what}

A backup is a full copy of your company's record (`world.db`): the team, every conversation, tasks, approvals and the whole history. It also saves the conversation ids that bots use to continue their talks.

- The app makes one by itself when it starts if the newest is more than a day old (about 30 seconds after opening), and then checks every hour.
- It keeps the **newest 14**. Older ones are deleted.
- They are in the `backups` folder inside your data folder (see [your data](your-data.html)). Only you can read them.

What is **not** in a backup:

- The vault, your company memory. It keeps its own history. See [vault and memory](vault-and-memory.html).
- The bots' working folders, approved automations and your keys and saved logins.

For a copy of more than the record, see [moving to a new computer](your-data.html#move).

## Make one now {#now}

Open **Settings → Your data** and press **Back up now**. Do this before you try something you are not sure about.

## Go back to a backup {#restore}

1. Open **Settings → Your data**. The list shows each backup with its date and size.
2. Press **Go back to this** next to the one you want.
3. The app asks: "Everything since then is set aside (it stays in this list). Go back?" Press **Yes, go back**.
4. The app restarts by itself and takes a few seconds. If it does not, close it and open it again.

Before it goes back, the app saves how things were just now as a backup of its own, shown as "how it was before you went back". So you can undo going back.

Going back brings your company to the state of that moment. Work done after it is not in the company any more (it is in the saved copy).

## "Your company's data can't be opened" {#damaged}

If the file that holds your company is damaged, the app cannot start your company. A window appears: **Your company's data can't be opened**. It says the newest backup's date.

- **Use the backup from …** puts the newest backup in its place. The damaged file is kept beside it as `world.db.damaged-<time>`. Nothing is deleted.
- **Show the files** opens the data folder.
- **Quit** closes the app.

If there is no backup yet, only "Show the files" and "Quit" are offered. If the backup cannot be opened either, the app says so, and your files stay untouched.

### Without a question (advanced)

For a computer where nobody sits to press a button, start the app with the environment variable `OFFIVELLE_RESTORE_BACKUP=1`. It then uses the newest backup at once, without asking. See [environment variables](environment-variables.html).

## Tips

- Copy the `backups` folder to a disk or cloud drive from time to time. The backups are on the same computer as your company: a lost computer loses both.
