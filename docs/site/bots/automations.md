# Automations

An automation is work a bot did once, turned into a small script that repeats it. It runs with **no AI**, so each run costs nothing. You approve the exact script before it ever runs.

![The Automations window](/docs/img/automations-panel.webp)

Open the list with the **Automations** button in the top bar.

## How one is made

1. A bot with the **Workspace** or **Full** ability does a job, such as a weekly sales report. See [Abilities](abilities.html).
2. The bot writes a small script in its own folder (Node `.mjs` or Python 3) that does the same job and prints the result as Markdown. If it needs data, it reads your connected apps or your company memory through a helper file, `offivelle.mjs`.
3. The bot **tests** it with a tool called `test_automation`. The test runs in the same box as a real run. Nothing is saved. A test has a time limit of 2 minutes.
4. The bot calls `propose_automation`. This sends the proposal to you.

You can start this yourself. Open a finished task and press **Make it repeat**. Choose Every week, Every day, Every month, Every hour or "Only when I press Run", and a day and time. Then press **Ask** and the bot's name. If the bot cannot write files, the form tells you to give it the **Workspace** ability first. You can also tell any bot with that ability: "make this a weekly automation". The CEO can do this for the team, but any bot with the ability may propose one.

The trigger choices a bot can propose: a schedule, a file arriving, a web address being called, or manual. See [When automations run](schedules.html) and [Webhooks](webhooks.html).

## Your approval

A proposal comes to [Approvals](approvals.html). The card shows when it runs, the command, whether it uses the internet, and where its output is saved.

- **Approve:** the automation turns on.
- **Decline:** it never runs, and its approved files are removed.

At most 10 proposals can wait for you at once.

The approval covers the **exact files**. Offivelle Bots stores their fingerprints. Before every run, it checks each file. If one changed, the run fails with "changed since the owner approved it". A changed script needs approval again.

## What a run can do {#runs}

Each run happens in a safety box:

- It can write only in its own run folder.
- It cannot read your logins (SSH keys, Claude and ChatGPT sign-ins, Offivelle Bots' keys).
- It reaches the internet only if you approved that ("uses the internet"). Otherwise it can reach only Offivelle Bots on your computer, which means your connected apps and company memory.
- A run stops after 10 minutes.
- Its output goes to your company memory as a note, by default in `Automations/<name>/…`, or where the proposal said. See [Vault and memory](vault-and-memory.html).

If a script reads outside content (for example an email), the note it writes is marked as coming from outside. Bots read such notes with care.

The safety box exists on Mac and Ubuntu. Where this computer has none (Windows), automations do not run.

## Manage them

In the Automations window each automation shows its name, the bot that wrote it, when it runs, when it runs next, how many times it ran, and how the last run went. You can:

- **Run now**: runs it at once. This works for every automation.
- **Pause** and **Turn on**. A paused automation does not run.
- Change the schedule, right in the list (Every hour, day, week, month, the weekday, the day and the time).
- Choose when to be told: **Tell me every run** or **Only when it fails**. Messages go to the activity feed and your phone.
- **Open result**: reads the note from the last run.
- **Script**: reads the approved script.
- **Delete**: removes it and its files.

**Three failures in a row pause an automation** ("Failed 3 times in a row") and the top bar button asks for attention. Look at the last result, fix the cause (often a bot rewrites the script and proposes it again), and press **Turn on**. Pressing Turn on starts the failure count again. A manual automation is never paused for failures.

## The kill switch and pauses

While the [kill switch](kill-switch.html) is on, automations do not run. While background work is paused, scheduled runs wait.

For the script helper that bots use, see [Automations helper](automations-helper.html).
