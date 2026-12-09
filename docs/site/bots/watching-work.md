# Watching a bot work

Each bot has a **Screen**. It shows what the bot is doing, step by step in plain words, and the thing it is making, as it is right now. You do not need to read code to follow it.

## Open the Screen

- In the 3D office: press a bot, then **Watch (name) work**.
- In the Chat view: pick a bot. Its screen is next to the conversation, or behind the **Screen** button on a narrow window. **Larger** opens it as large as the window.

The window is called "(name)'s screen".

## What you see


![A bot's Screen: its steps in plain words and the page it is making](/docs/img/bot-screen.webp)
### Now

At the top, one line says what the bot is doing now, or "Nothing in progress right now". While the bot works there is a **Stop** button. When it has finished a job, **Explain simply** asks the bot to put what it did in plain words (**Explain again** asks once more). The answer shows under "In plain words". In Settings you can choose that the bot explains every job by itself.

### Steps

The left side lists the steps in order, with the time of each. A step that repeats shows "×2", "×3" and so on. Under a step, **Why?** shows what the bot itself said just before it did it. When a job has three or more steps, the bot writes a plan first. You see it as "The plan", with a bar ("2 of 5 done") and each step marked done, in progress or not started.

Press **Show the real thing** to see the technical details of each step: the command it ran, what it wrote to a file, before and after a change, what it looked for, the page it read and what the computer answered. **Hide the technical details** goes back.

### What the bot is making

The right side shows the result as it is being made: a page, a document or a picture. If it makes several files, buttons pick which one to look at. If a file cannot be shown, the Screen says where it is in the bot's folder. Before there is anything, it says "Nothing to show yet".

A bot that has a computer of its own has two tabs: "What (name) is making" and "(name)'s computer". The Screen switches to the computer tab by itself while the bot uses it.

## Desk monitors

In the 3D office, the monitor on a bot's desk shows a small copy of the same thing: the page, document or picture the bot is making, or the step it is on in plain words. When there is nothing to show, the monitor stays dark.

## If a bot may be stuck

If the last steps did not work, the same step repeats, or nothing happened for some minutes, a card says "(name) may be stuck". It offers **Stop** and **Let it carry on**. Nothing is done unless you press a button.

## Undo a job's file changes

When a job changed files, the step has a short list: new, changed and removed files. Press **Undo these changes**, then **Yes, undo**, to put all of those files back as they were before the job. Afterwards the step says "Undone", and **Bring the changes back** reverses the undo. Very large files that changed cannot be put back, and the step says how many.

## Other ways to watch

- The bot's card has **Show activity**, a live list of what it does, with counts of tool calls, errors and lines.
- **Follow** (key F) keeps the camera on one bot. See [The office and the Chat view](office-and-chat.html).
- When a bot needs your OK, you see it in [Approvals](approvals.html).
