# Answering approvals from your phone

When a bot needs your OK, you can answer from your phone, by a notification or by Telegram. Requests that could do real harm still wait for you to confirm them on your computer.

For what an approval is, read [Approvals](approvals.html).

## Where requests reach you

- **Notifications on your phone.** Turn them on in Settings → Phone, on the phone itself. They need the secure Tailscale address. Requests, questions and finished work arrive, and a request has **Approve** and **Deny** buttons right in the notification. See [Your team on your phone](phone.html).
- **Telegram.** Link a Telegram chat and requests come there with buttons. See [Telegram](telegram.html).
- **The phone's own page.** Open the app from the home screen and answer in the app.

On the computer, the desktop app shows a system notification when someone needs your OK and the window is in the background. You can switch that off in Settings → Mac app → Notifications.

## High-risk requests need the computer

By default, a high-risk request that you approve from the phone is not carried out yet. It waits until you confirm it on your computer. The desktop app tells you with a notification: "approved on your phone, confirm here".

The app counts these as high risk:

- paying or spending money;
- deleting or overwriting things;
- pushing or publishing code, or publishing and installing;
- sending to customers or other people outside;
- running commands that cannot be checked first.

Other requests work from the phone as before. **Deny** always works from the phone.

## Phone safety settings

Find them in Settings → Phone → **Phone safety**. They can only be changed on your computer, so a lost phone cannot turn them off.

- **Send me a test approval**: sends a harmless request to Telegram and to notifications, so you can check that they arrive. Answering it does nothing.
- **High-risk requests need the Mac**: on by default. Turn it off only if you accept that a phone alone can approve risky work.
- **Phone buttons can approve for**: 1, 4, 12, 24 or 72 hours. The default is 12 hours. An **Approve** on an older Telegram message or notification is refused, and the request keeps waiting for you on the computer. Decline always works.

## What Telegram shows

If a Telegram bot is linked, Settings → Phone also has **Telegram shows**:

- **Everything**: commands, emails, notes and replies.
- **Titles only**: short lines, but no commands, emails or notes.
- **Only "something is waiting"**: no work details go through Telegram. You can still decline from Telegram, but not approve.

Telegram can read what its bots send and receive, because bot chats are not end-to-end encrypted. Choose how much it may see.

## If you lose your phone

Sign it out in Settings → Phone → **Signed in away from this Mac**. It stops working at once. See [Devices](devices.html). You can also pull the [kill switch](kill-switch.html).
