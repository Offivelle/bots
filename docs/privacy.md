# Privacy: what Offivelle Bots sends, and what it never sends

Offivelle Bots runs on your computer. Your messages, files, company memory, agents' work, passwords and
keys stay there. The only things that leave your computer are:
- what your AI brain needs (ChatGPT or Claude receive your agents' prompts, as with any use of those
  services; a local model sends nothing);
- what you connect yourself (email, calendar, Telegram and other apps you link);
- checks for app updates and for the list of local models (plain downloads from Offivelle Bots' site);
- **notifications on your phone, only if you turn them on** (see below);
- **anonymous usage counts, only if you say yes.**

## Your phone (off unless you turn it on)

Settings → Phone lets your own phone reach Offivelle Bots:
- **On your Wi-Fi:** Offivelle Bots also answers on this Mac's home-network address. Nothing leaves your
  home network.
- **Anywhere, with Tailscale:** your Mac and phone talk over Tailscale, a private network between
  your own devices (encrypted end to end; Tailscale's servers only help them find each other).

Either way, the link in the QR code signs the phone in — keep it to yourself.

**Notifications:** if you turn them on, requests, questions and finished work are sent to your
phone through Apple's or Google's push service, the way every phone notification travels. Each one
is encrypted on your Mac for that one phone (Web Push), so the push service can deliver it but not
read it. Turn them off in the phone's settings, or remove the app.

## Apps through Composio (only if you connect it)

Composio is a separate company. If you paste your own Composio key in Apps, your agents can work in
the apps you sign in to there (Gmail, Slack, Google Sheets and many more). Then:
- **What passes through Composio:** every request an agent makes to one of those apps, and the
  answer (for example the emails it reads, or the message it sends). Composio keeps your sign-ins
  to those apps; Offivelle Bots never sees those passwords. Composio's own privacy policy applies.
- **What Composio gets about you from Offivelle Bots:** your key, and a random name made on this
  computer for your company (not your name or email).
- **What stays here:** your key is kept on this computer, and agents never see it. Offivelle has no
  server in between: your computer talks to Composio directly.
- **Your browser** loads the apps' logos from the addresses Composio lists.
- **Still your call:** reading runs on its own; anything that sends, changes or deletes waits for
  your OK, like every other app. Agents are not given Composio's remote computer or the tool that
  manages your sign-ins.
- **To stop:** disconnect one app in the list, or disconnect Composio in Apps (the key is deleted
  from this computer). To delete what Composio holds, use your Composio account.

## Anonymous usage counts (off unless you turn them on)

During setup, and in Settings → Privacy, Offivelle Bots asks once whether to send anonymous counts. Until
you say yes, nothing is sent. If you say yes, at most once a day it sends exactly this (you can see
your own next one before deciding):

```json
{
  "v": 1,
  "id": "a random id made when you said yes",
  "version": "0.2.0",
  "app": "desktop",
  "os": "mac",
  "arch": "arm64",
  "brains": ["claude", "codex"],
  "agents": "2-5",
  "jobs": "3-9"
}
```

| Field | Meaning |
|---|---|
| `id` | A random number for this install. Not linked to you, your Apple ID or your AI accounts. A new one is made if you turn counts off and on again. |
| `version`, `app`, `os`, `arch` | Which Offivelle Bots, and Mac/Windows/Linux, Apple silicon or Intel. |
| `brains` | Which AI your team uses: ChatGPT (`codex`), Claude, or local. |
| `agents` | How many agents, in bands: 1, 2–5, 6–20, 21+. |
| `jobs` | Tasks finished in the last day, in bands: 0, 1–2, 3–9, 10+. |

Never sent: your messages, files, company or people's names, task titles, email addresses, keys,
folder paths, or anything your agents read or write.

**Why:** to know whether Offivelle Bots actually helps — how many companies get work done each week, and
whether people come back after a week and a month — and which computers and brains to support.

**Where it goes:** a small counter Offivelle Bots runs on Cloudflare (its full code is in `apps/usage/`).
It stores one row per install per day with the fields above and the date. It does not store your
IP address, and its request logs are switched off. Rows are deleted after 400 days.

**Turning it off:** Settings → Privacy. Turning it off also asks the counter to delete everything it
received from this install, and forgets the id on your computer.

## Problem reports and ideas (only when you press Send)

Settings → About → "Report a problem or send an idea" (also in the Help menu) lets you tell the
makers what went wrong or what you wish for. Nothing is sent until you press **Send**, and
"See exactly what is sent" shows every character first. You can also copy the report or save it to
a file and send it yourself.

A report carries:

- what you wrote;
- if you leave "Add details about this computer and app" ticked: the app's version, your system
  (macOS, Windows or Linux, the chip, memory size), which AI tools are installed, their versions
  and whether they are signed in (yes or no, and the plan's name), counts (how many agents, tasks
  by state, connected apps by kind, automations), and the last errors the app itself ran into.

Never in a report: your messages, notes, files, task titles, company or people's names, e-mail
addresses, keys or sign-in tokens. Error texts are cleaned of addresses, keys, your home folder
and your account name before they are shown to you.

**Where it goes:** the same small service on Cloudflare (`apps/usage/`, `/v1/report`), which stores
the report and forwards it to the makers' inbox. It stores no IP address and no install id, so a
report cannot be tied to the usage counts above. Reports are deleted after 400 days.

## Crash reports (off until you say yes)

The first time the app runs into an error it could not handle (a screen that failed to draw, or
its background part stopped by an error), it asks once whether it may tell its makers when this
happens. Until you answer, nothing is sent; what happened is kept on your computer (at most the
newest five). "No" throws those away and none is kept again. You can change your answer in
Settings → Privacy, and "See what would be sent" shows the exact text before you decide.

A crash report holds: where it happened (which screen, or the background part), the error's own
words and the place in the program, the app's version and the kind of computer. Sign-in tokens,
keys, e-mail addresses, your home folder and your account name are taken out first. It never
holds your messages, files, company data or names.

## Looking up the newest versions

To tell you when Claude Code or Codex has an update, the app asks the public package registry
(registry.npmjs.org) for their newest version numbers. The request names only those two public
packages.
