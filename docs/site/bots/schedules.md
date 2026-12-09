# When automations run

An automation can start in four ways. A schedule is one of them: it is not a separate feature. This page explains all four, and how scheduled runs behave.

## The four triggers

| Trigger | The automation runs |
|---|---|
| Schedule | Every hour, day, week or month |
| File | When a file arrives in its inbox folder |
| Webhook | When its private web address is called. See [Webhooks](webhooks.html) |
| Manual | Only when you press **Run now** |

You can press **Run now** on any approved automation, whatever its trigger. A bot chooses the trigger when it proposes the automation. You see it on the approval. See [Automations](automations.html).

## Schedules

| Choice | Meaning |
|---|---|
| Every hour | At a minute past each hour (for example :00 or :30) |
| Every day | At a time you choose, such as 09:00 |
| Every week | On a weekday at a time. Default: Monday at 09:00 |
| Every month | On a day of the month, from 1 to 28, at a time. Default: day 1 at 09:00 |

Times use **this computer's clock and time zone**. Months stop at day 28 so that every month has the day.

### Change a schedule

In the Automations window, the schedule is a row of menus. Change **Every hour / day / week / month**, the weekday, the day, or the time. The change takes effect at once, and "next" shows the new next run. You do not need to approve the script again for a new time.

### When your computer is off

Automations run inside Offivelle Bots. They run only while it runs on your computer.

- The app checks the clock every 30 seconds.
- If the computer was asleep or the app was closed at the planned time, the automation runs **once** after it wakes or starts. It does not run once for every missed time.
- The next run is then set from the current time.

### What stops a schedule

- **Pause**, or the automation being paused after **three failures in a row**.
- The [kill switch](kill-switch.html).
- Background work being paused: scheduled runs wait until you resume.
- A run that is still going. An automation never runs twice at the same time.

## Files

A file automation has an **inbox folder**. Open **Script** in the Automations window to see its path: "Drop files into … — each one starts a run."

- Each file starts one run. The file is the script's input.
- Files are handled oldest first, up to 20 at a time, a moment after they arrive.
- A handled file moves to a `done` folder next to the inbox.
- Files whose names start with a dot are ignored.

## Manual

A manual automation runs only when you press **Run now**. It is never paused for failures.

## Where the results go

Whatever started it, a run that works and prints something saves its output as a note in your company memory, and the Automations window shows the time, how long it took, and the first lines of the result. See [Automations](automations.html#runs).
