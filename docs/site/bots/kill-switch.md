# Pause all and the kill switch

Two buttons stop your team: "Pause all" holds back new work, and the kill switch ("Stop everything") ends all work at once. This page says what each one does, where to find it and how to undo it.

## Pause all {#pause}

Use this when you want a quiet time but do not want to cut anything off.

- Work that is running right now finishes its current turn (one round of a bot's thinking and doing).
- Tasks and updates wait. Nothing new starts in the background.
- Your own messages to a bot still go through.

To pause, press the pause button in the top bar. A strip appears under the top bar that says "Paused — tasks and updates wait. Your own messages still go through." To go on, press **Resume** in the top bar or in the strip.

## The kill switch {#kill}

Use this when something is going wrong and you want everything to stop now.

When you use it:

- Every running bot is stopped.
- Everything that waits for your OK is declined (the note says "Kill switch").
- Tools from the [Library](library.html) that were running are stopped.
- Nothing new starts: a bot's message, a task or an automation is refused until you release it.
- Your team's files are not deleted.

### Where it is

- **Top bar:** the red power button. Press and **hold it for 1.5 seconds**. The hold is on purpose, so you cannot press it by mistake. If you cannot hold a button, focus it and press Shift+Enter.
- **Menu bar or tray:** the app's icon has a menu with "Pause all" (it changes to "Resume all" while paused) and "Stop everything (kill switch)". On a Mac this icon is in the menu bar. On Windows and Ubuntu it is in the system tray; open its menu with the right mouse button. With several companies or projects, these two act on every project at once (see [companies and projects](companies-and-projects.html)); the buttons in the window act on the project shown there.
- **Telegram:** if you linked Telegram, send `/pause`, `/resume` or `/stop`. `/stop` asks you to confirm with a button first. See [Telegram](telegram.html).
- **One bot only:** each bot's card and Screen have a **Stop** button. It ends what that bot is doing and declines its waiting requests.

### Releasing it {#release}

While the kill switch is on, a red strip under the top bar says "Kill switch is on — every agent is stopped and nothing new starts." In the top bar, the power button becomes **Release**. The strip has the same button.

1. Press **Release**.
2. Work that was waiting starts again.

Requests that were declined stay declined. Ask the bot again if you still want that action.

The kill switch is saved in your company's record, so it does not disappear if you close the app. Telegram's `/resume` releases it too.

> **Tip:** If you share the company with people, anyone from manager role up can stop everything. Only an admin or the owner can release it. See [team members](team-members.html).

## A bot paused on its own {#held}

A bot can also be paused by the app itself. This is the flood guard: when a bot asks for your OK too often, the app pauses it. The details are in [risky actions](risky-actions.html#flood).

A paused bot shows a note on its card: "Paused: they asked for your OK too often." Its background work waits. What to do:

1. Press **Their requests** to see what it asked for.
2. Decide on those requests.
3. Press **Resume** on the bot's card.

Resuming is only possible on the Mac, not from a phone. After you resume a bot, its count of requests starts again.

## How the three differ

| | Pause all | Kill switch | A bot paused on its own |
|---|---|---|---|
| Stops running work | No, the turn finishes | Yes, at once | Yes, for that bot |
| New background work | Waits | Refused | Waits |
| Your own messages | Go through | Refused | Go through |
| Waiting requests | Stay | Declined | Stay |
| Undo with | Resume | Release | Resume on the bot's card |

> **Note:** With the kill switch on, a bot cannot start its own computer either. Release it first.
