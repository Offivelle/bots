# Pausing projects

Every project keeps working at the same time, even when you look at another one. This page shows how to pause and resume a project, what the states mean, what is shared between projects, and what is not there yet.

> **Note:** This is only in the Mac app. See [Companies and projects](companies-and-projects.html).

## All projects work at once

Each project has its own daemon (the background program that runs its world). All of them run together. When you open another project, the first one does not stop: its team keeps working, and its approvals keep waiting for you.

Many projects use more of your Mac's memory and processor, and more of your AI plan's limits. Pause the ones you do not need.

## Pause and resume

1. Click the company name at the top-left.
2. Next to a project, press **Pause**. Its daemon stops. Its files and memory are kept.
3. Press **Resume** to start it again. Opening a paused project also resumes it.

You can also use **Pause this project** and **Resume this project** in the menu bar list.

What you cannot pause:

- **The project on screen.** Open another project first.
- **The first project**, the world that was on your Mac before. It is the one that was always there.


## What the states mean

| State | What it means |
|---|---|
| (nothing) | It is running. |
| **starting** | Its daemon is starting. A first start can take up to a minute. |
| **paused** | You paused it, or it is stopped. Nothing runs for it. |
| **stopped — see the log** | It stopped several times in a row (more than three in a minute). The app shows a notification. The log may say why. Press **Resume** to try again. |
| **can't be opened** | Its data file cannot be opened. Its files are untouched. The log may say more. |
| **open in another copy** | Another copy of Offivelle Bots runs this project. Close the other copy, then resume the project here. |

When a project stops by itself, the Mac shows a notification: "Company · Project stopped".

If another program takes a project's ports, the app moves the project to a free pair of ports by itself.

## What is shared and what is not {#shared}

- **ChatGPT and Claude sign-ins are shared.** You sign in once for the whole Mac. See [ChatGPT](chatgpt.html) and [Claude](claude-plan.html). Each project's own brain choices, limits and budget are its own.
- **Connected apps are separate for each project.** Connect email, calendar and the others again in each project. See [Connecting apps](connecting-apps.html).
- **Telegram needs one bot for each company.** A Telegram bot can be used by one project only. Make another bot for another company. See [Telegram](telegram.html).
- Containers, bot computers and git branches carry the project's id in their names, so two projects never share one.

## Requests from every project

A request in any project reaches you, whichever project the window shows:

- The number beside the menu-bar icon counts the requests of all your projects, and each project in the menu says how many of its requests wait.
- A notification names the company and project. Clicking it opens that project.
- **Pause all** and **Stop everything (kill switch)** in the menu bar act on every project.

The command line tool works with every project too: see [The command line tool](cli.html).
