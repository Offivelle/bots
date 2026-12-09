# Usage counts and crash reports

Offivelle Bots can send two kinds of anonymous information to its makers. Both are **off until you say yes**, and you can see exactly what would be sent. This page says what each contains and how to change your answer.

## Anonymous usage counts {#usage}

You are asked once, during setup: "Help improve Offivelle Bots by sending anonymous counts once a day". Press **What is sent?** next to it to see the exact text. Until you say yes, nothing is sent.

If you say yes, at most once a day the app sends one small message:

| Field | What it is |
|---|---|
| `id` | A random number for this install. Not linked to you, your Apple ID or your AI accounts. |
| `version`, `app`, `os`, `arch` | Which Offivelle Bots, Mac, Windows or Linux, and Apple chip or Intel/other. |
| `brains` | Which AI your team uses: ChatGPT, Claude or a local model. |
| `agents` | How many bots, in bands: 1, 2–5, 6–20, 21+. |
| `jobs` | Tasks finished in the last day, in bands: 0, 1–2, 3–9, 10+. |

Never sent: your messages, files, names of people or companies, task titles, email addresses, keys, folder paths, or anything your bots read or write. The service stores no internet address of yours.

The makers use the counts to see whether the app helps people, and which computers and brains to support.

### Change your answer

Open **Settings → Privacy**.

- **Help improve Offivelle Bots** is the switch. Under it you see "Last sent" and the list **What is sent**, with **The exact message**.
- Turning it **off** forgets the random id on your computer and asks the service to delete everything it got from this install.
- Turning it on again makes a new random id.

## Crash reports {#crash}

Sometimes the app runs into an error it cannot handle: a screen that fails to draw, or its background part stopped by an error. It recovers, and then asks once: **Offivelle Bots ran into a problem. May it tell its makers when this happens?**

- Until you answer, nothing is sent. The report is kept on your computer. At most the newest five are kept.
- **See what would be sent** shows the exact text.
- **Yes, send crash reports** sends the ones that were waiting, and later ones when they happen.
- **No** throws the waiting ones away. None is kept again.

A crash report holds: where it happened (which screen, or the background part), the error's own words and the place in the program, the app's version and the kind of computer. Sign-in tokens, keys, email addresses, your home folder and your account name are taken out first. It never holds your messages, files, company data or names.

### Change your answer

Open **Settings → Privacy** and use the **Send crash reports** switch. If a copy of the app has no address to send to, the switch is off and the note says so.

## What is different from a problem report

A problem report is something you write yourself, and it is sent only when you press **Send**. See [report a problem](report-a-problem.html).

## More

The full privacy text is on [the Privacy page](/privacy.html). The app also checks the public package list (registry.npmjs.org) for the newest versions of Claude Code and Codex. That request names only those two packages. Where your other data goes is in [your data](your-data.html#leaves).
