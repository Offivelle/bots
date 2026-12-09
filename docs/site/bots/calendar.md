# Calendar

Your bots can look at your schedule and propose new events. New events and deletions always wait for your OK. This page shows how to connect a calendar that uses CalDAV, the standard way calendars talk to other programs.

## Which calendars work

- **iCloud**
- **Fastmail**
- **Other CalDAV**: Nextcloud and other servers that give you a CalDAV address.

You sign in with an **app password**: a separate password made for one program, not your normal password.

> **Google Calendar and Outlook:** these do not work with app passwords here. Connect Google Calendar through [Composio](composio.html) or Zapier. Outlook calendars have no CalDAV, so use Composio or Zapier for them too.

## Connect your calendar

1. Open **Apps & connectors** and press **Calendar (CalDAV)**.
2. In **Calendar**, choose **iCloud**, **Fastmail**, or **Other CalDAV (Nextcloud, own server…)**.
3. For other servers, type the **CalDAV address**, for example `https://cloud.example.com/remote.php/dav`.
4. Type your **Apple Account email** (iCloud) or **Username**.
5. Make an app password and paste it in **App password**. For iCloud and Fastmail the form shows the steps and a button for the right page. For iCloud, your Apple Account needs two-factor authentication.
6. Press **Connect**.

If you change your main Apple password, Apple removes all app-specific passwords. Make a new one and use **Reconnect / refresh tools**.

## What bots can do

| Tool | What it does | Default |
|---|---|---|
| List calendars | Shows the calendars in the account | Runs on its own |
| See events | Shows events between two dates. Without dates: today and the next 7 days, in this computer's time zone | Runs on its own |
| Add an event | Adds an event. If you list invitees, the calendar server emails them an invitation | Asks you first |
| Delete an event | Deletes an event | Asks you first, marked "can delete" |

A request to add or delete comes to [Approvals](approvals.html) with the details. Read it carefully when it has invitees: they get a real email.

You can switch any tool to **Runs on its own** or **Off**, and choose which bots may use the calendar, in **Settings** next to the connection. See [Connecting apps](connecting-apps.html#settings).

## Good to know

- Event times that carry no time zone are read as this computer's local time.
- Event titles and notes can be written by other people (an invitation, for example). Bots treat them as outside content. See [Prompt injection](prompt-injection.html).
- **Disconnect** deletes the saved password from this computer. Each [company project](companies-and-projects.html) keeps its own connections.
