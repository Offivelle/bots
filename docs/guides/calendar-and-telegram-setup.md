# Connectors guide: calendars (CalDAV) and the Telegram approvals bot

Author: Lena (Agent Runtime Engineer) · Task: task-12cd85 · Date: 2026-10-06
Status: research only. No accounts made, no bots made, no tokens seen.

How to read this: every fact has a source link. **UNVERIFIED** means I could not find it on the
provider's own site. It may still be right, but Builder should test it before relying on it.

---

## 1. Summary table

| Service | CalDAV URL | Auth the owner uses | Verified on provider's own site? |
|---|---|---|---|
| iCloud | `https://caldav.icloud.com` (port 443) | App-specific password + Apple Account email. Needs two-factor on. | Auth: **yes**. Server URL: **no — UNVERIFIED** (Apple publishes no CalDAV page) |
| Fastmail | `https://caldav.fastmail.com/` | App password (scope "Calendars (CalDAV)") + full Fastmail address | **yes** |
| Google Calendar | `https://apidata.googleusercontent.com/caldav/v2/CALENDAR_ID/user` | **OAuth 2.0 only.** No app passwords. Needs a Google Cloud project + OAuth client | **yes** |
| Nextcloud | `https://<server>/remote.php/dav/principals/users/<username>/` | App password (from Settings → Security → Devices & sessions) + username | **yes** |
| Outlook.com / Microsoft 365 | **No CalDAV.** Use Microsoft Graph: `https://graph.microsoft.com/v1.0/me/events` | **OAuth 2.0 only** (Microsoft sign-in, scopes `Calendars.Read` / `Calendars.ReadWrite`) | Graph route: **yes**. "No CalDAV": **UNVERIFIED** (no Microsoft page says it directly) |

**What this means for the product, in one line:** three services (iCloud, Fastmail, Nextcloud) work
with "paste an app password". Google and Microsoft need an OAuth sign-in flow, which is a bigger build.

---

## 2. Calendars, one by one

### 2.1 iCloud

- **Server:** `caldav.icloud.com`, HTTPS, port 443. Clients discover the real per-user address
  (it looks like `https://pXX-caldav.icloud.com/<user-id>/calendars/...`).
  **UNVERIFIED** — from third-party guides only. Apple has a mail settings page but no calendar one.
  Sources: [Nylas iCloud CalDAV settings](https://cli.nylas.com/guides/icloud-caldav-settings),
  [OneCal guide](https://www.onecal.io/blog/how-to-integrate-icloud-calendar-api-into-your-app).
- **Username:** the Apple Account email. **UNVERIFIED** (same third-party sources).
- **Password:** an app-specific password, not the normal Apple password.
  Source: [Apple – Sign in to apps with your Apple Account using app-specific passwords](https://support.apple.com/en-us/102654).
- **Owner steps** (from the Apple page above):
  1. Two-factor authentication must be on for the Apple Account.
  2. Sign in at [account.apple.com](https://account.apple.com).
  3. Go to **Sign-In and Security → App-Specific Passwords**.
  4. Choose **Generate an app-specific password** and follow the steps.
  5. Paste it into Offivelle Bots once.
- **Good to know** (same Apple page):
  - Up to 25 app-specific passwords can be active at once.
  - Revoke one any time in the same place ("Remove" or "Revoke All").
  - **Changing the main Apple password revokes all app-specific passwords.** The connector will
    then fail with an auth error. Offivelle Bots must show this loudly and ask the owner for a new one.

### 2.2 Fastmail

- **Server:** `https://caldav.fastmail.com/`, SSL/TLS required.
- **Username:** the full Fastmail email address.
- **Password:** an app password. "You cannot use your regular Fastmail password."
- Source for all three: [Fastmail – Server names and ports](https://www.fastmail.help/hc/en-us/articles/1500000278342).
- **Owner steps:**
  1. Fastmail **Settings → Privacy & Security → Integrations → New app password**.
  2. Pick access **"Calendars (CalDAV)"** (least access; do not pick "everything").
  3. Paste it into Offivelle Bots once.
  - Menu path: **UNVERIFIED** on Fastmail's own site; it comes from the same help article via search
    summaries and [CalendarBridge's guide](https://help.calendarbridge.com/user-docs/connecting-caldav-accounts/). Fastmail renames menus now and then.
- If a client cannot auto-discover, the full calendar URL is shown in **Settings → Calendars →
  (calendar) → Export**. **UNVERIFIED** (third-party: [CalendarBridge](https://help.calendarbridge.com/user-docs/connecting-caldav-accounts/)).

### 2.3 Google Calendar

- **Endpoints** (source: [Google – CalDAV API developer's guide](https://developers.google.com/workspace/calendar/caldav/v2/guide)):
  - Principal: `https://apidata.googleusercontent.com/caldav/v2/CALENDAR_ID/user`
  - Events: `https://apidata.googleusercontent.com/caldav/v2/CALENDAR_ID/events`
  - `CALENDAR_ID` is usually the owner's Gmail address for the main calendar.
  - The old `https://www.google.com/calendar/dav` "is deprecated and is no longer supported."
- **Auth:** "The connection must be made over HTTPS and must use the OAuth 2.0 authentication
  scheme." So **app passwords do not work** for Google CalDAV. (Same source.)
- **Setup Google requires** (same source):
  1. Create a project in the Google Cloud / API Console.
  2. Enable the **CalDAV API**.
  3. Create an **OAuth 2.0 client ID**.
  4. Use that client ID to run the sign-in flow.
- **Scopes** (source: [Google Calendar API – auth scopes](https://developers.google.com/workspace/calendar/api/auth)):
  - Read only: `https://www.googleapis.com/auth/calendar.readonly`
  - Read + write: `https://www.googleapis.com/auth/calendar` (also allows sharing and permanent delete)
  - Events only: `.../auth/calendar.events` and `.../auth/calendar.events.readonly`
- **Catch:** a public app using these scopes "must complete a verification process" with Google,
  or users see an "unverified app" warning (same source). Two options for Builder:
  - (a) Offivelle Bots ships one verified OAuth client (Google review work, our name on it), or
  - (b) each owner makes their own Cloud project and client (hard setup, ~15–20 min, breaks rule 8).
  Effort estimate is mine: **UNVERIFIED**.
- **Note:** Google's REST Calendar API (not CalDAV) uses the same OAuth and scopes. If we build OAuth
  anyway, the REST API may be simpler than CalDAV. This is my opinion, not a sourced fact.

### 2.4 Nextcloud

- **Server address** (source: [Nextcloud manual – iOS sync](https://docs.nextcloud.com/server/latest/user_manual/en/groupware/sync_ios.html)):
  `https://<your-nextcloud-domain>/remote.php/dav/principals/users/<username>/`
  - The base `https://<domain>/remote.php/dav/` also works for clients with auto-discovery.
    **UNVERIFIED** on nextcloud.com (third-party: [SuiteCRM CalDAV guide](https://docs.suitecrm.com/user/integrations/caldav-guide/), [DAVx⁵](https://davx5.com/tested-with/nextcloud)).
  - A single calendar lives at `.../remote.php/dav/calendars/<username>/<calendar-name>/`.
    **UNVERIFIED** (same third-party sources). In the Calendar app, the calendar's link icon shows its
    "internal link".
- **HTTPS:** the iOS guide says not to disable SSL and to use a valid certificate on port 443.
  Self-hosted servers with self-signed certs will fail; Offivelle Bots should show a clear error, not retry.
- **Auth:** app password ("device-specific password"). Source: [Nextcloud manual – Manage connected browsers and devices](https://docs.nextcloud.com/server/latest/user_manual/en/session_management.html).
  - With two-factor on, "device-specific passwords are the only way to configure clients."
  - Nextcloud shows the password only once.
- **Owner steps** (same two Nextcloud pages):
  1. Avatar (top right) → **Personal settings → Security**.
  2. Under **Devices & sessions**, type an app name (e.g. "Offivelle Bots") → **Create new app password**.
  3. Paste the login name and password into Offivelle Bots right away.
  4. To cut access later: open the menu next to that device and revoke it.

### 2.5 Outlook.com and Microsoft 365

- **No CalDAV.** Microsoft's calendars do not offer a CalDAV server.
  **UNVERIFIED** — I found no Microsoft page that says this outright. Every source agrees, but they
  are community or third-party: [Microsoft Q&A (independent advisor, 2025)](https://learn.microsoft.com/en-us/answers/a/12233453),
  [emClient forum](https://forum.emclient.com/t/how-to-use-caldav-with-hotmail-outlook-com/55895).
- **The supported way: Microsoft Graph.** Source: [Microsoft – Outlook calendar API overview](https://learn.microsoft.com/en-us/graph/outlook-calendar-concept-overview).
  - "Most features in the Outlook calendar API apply to calendars in personal Microsoft accounts
    and work or school accounts." So one build covers Outlook.com and Microsoft 365.
  - Read events: `GET https://graph.microsoft.com/v1.0/me/events`
    (source: [List events](https://learn.microsoft.com/en-us/graph/api/user-list-events?view=graph-rest-1.0)).
  - Permissions, least to most: `Calendars.ReadBasic`, `Calendars.Read`, `Calendars.ReadWrite`.
    All three work for personal and work accounts (same source).
  - Auth: `Authorization: Bearer {token}`, i.e. **OAuth 2.0 only**. No app passwords.
- **Owner steps:** with an Offivelle Bots app registration, the owner just clicks "Sign in with Microsoft"
  and approves calendar access. Without one, they would need to register their own app in Microsoft
  Entra — too hard for our users. **UNVERIFIED** (design note, not from a source).
- **Do not use EWS.** "On October 1, 2026, we will start blocking EWS requests from non-Microsoft
  apps to Exchange Online." That date has passed. Source: [Microsoft 365 Dev Blog – Retirement of EWS in Exchange Online](https://devblogs.microsoft.com/microsoft365dev/?p=15312).
  The full shut-off on 1 April 2027 is from third parties only: **UNVERIFIED**
  ([U. Waterloo notice](https://uwaterloo.ca/science-computing/news/retirement-exchange-web-services-ews-october-1-2026)).

---

## 3. Telegram approvals bot

### 3.1 Owner steps to create the bot and get its token

Offivelle Bots never creates the bot. The owner does this once in their own Telegram app.

1. In Telegram, open **[@BotFather](https://t.me/botfather)** (check the blue verified tick;
   fake look-alikes exist — the tick advice is **UNVERIFIED**, common sense).
2. Send **`/newbot`**.
3. BotFather asks for a **name** (shown in chats, e.g. "My Offivelle Bots").
4. BotFather asks for a **username**. Rules: 5–32 characters, Latin letters, numbers and
   underscores only, not case sensitive, and it **must end in "bot"** (e.g. `dana_offivelle_bot`).
5. BotFather replies with the **token**, a string like `110201543:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw`.
   It "is required to authorize the bot."
6. Paste the token into Offivelle Bots' Connectors screen. Do not paste it anywhere else.
7. **Open the new bot in Telegram and press Start / send it a message.** Bots cannot message
   someone first, so this step is required before approvals can arrive.

Sources: steps 2–5: [Telegram – Bot features, BotFather section](https://core.telegram.org/bots/features#botfather);
step 7: [Telegram – Bots intro](https://core.telegram.org/bots) ("Bots can't start conversations with users.").

**If the token leaks:** treat it "like a password and don't share it with anyone". It "can also be
revoked at any time via @BotFather". Source: [Telegram – bot tutorial](https://core.telegram.org/bots/tutorial).
BotFather's `/token` command makes a new one ([features page](https://core.telegram.org/bots/features#botfather)).
The exact menu path (e.g. `/mybots` → bot → API Token → Revoke) is **UNVERIFIED**; BotFather's menus
change. Anyone with the token can read the bot's incoming messages and send as the bot.

**2026 note:** I could not confirm on telegram.org whether BotFather now also has a web "Mini App"
screen. The `/newbot` chat flow above is the documented path. **UNVERIFIED** for any newer UI.

### 3.2 What Telegram can see (privacy facts for the owner)

- **Bot chats are cloud chats, not end-to-end encrypted.** Cloud chats use "client-server/server-client
  encryption"; only Secret Chats use "client-client" (end-to-end) encryption.
  Source: [Telegram FAQ](https://telegram.org/faq).
  - Secret chats are one-to-one between devices. That bots cannot use secret chats is
    **UNVERIFIED** (no Telegram page says it directly), but nothing in the docs offers it.
  - **So: Telegram's servers can read every approval message and button press.**
- **Telegram stores cloud chat messages on its servers** "so that you can access your data from any
  of your devices" ("heavily encrypted" at rest, with Telegram holding the keys).
  Source: [Telegram Privacy Policy §3.3.1](https://telegram.org/privacy).
- **The bot gets** your messages to it, plus your public profile: screen name, username and profile
  pictures. Source: [Privacy Policy §6.3](https://telegram.org/privacy).
- **Bot developers are not Telegram** ("completely independent from us", §6.4). Here the "developer"
  is the owner's own Offivelle Bots on their own computer, so messages go Telegram → owner's machine only.
- **Bots keep little history:** "older messages may be removed by the server shortly after they have
  been processed." Source: [Telegram – Bots intro](https://core.telegram.org/bots).
- **Undelivered updates wait at most 24 hours** on Telegram's server. If Offivelle Bots is off for longer,
  button presses from that time are lost. Source: [Bot API – Getting updates](https://core.telegram.org/bots/api#getting-updates).
- **In groups, bots run in Privacy Mode by default** and see only commands and replies meant for them.
  Source: [Bot features – privacy mode](https://core.telegram.org/bots/features#privacy-mode).
  We should use a private 1-to-1 chat, not a group.

**Plain advice for the owner:** approvals on Telegram are fine for "Approve / Deny", but do not
expect them to be private from Telegram. Keep secrets, full emails and personal data out of them.

### 3.3 Bot limits that matter for approvals

| Limit | Value | Source |
|---|---|---|
| Messages in one chat | about 1 per second; bursts then HTTP 429 errors | [Bots FAQ](https://core.telegram.org/bots/faq) |
| Messages in a group | 20 per minute | [Bots FAQ](https://core.telegram.org/bots/faq) |
| Broadcast across chats | about 30 per second (more only with paid broadcasts) | [Bots FAQ](https://core.telegram.org/bots/faq) |
| Text per message | 1–4096 characters | [Bot API – sendMessage](https://core.telegram.org/bots/api#sendmessage) |
| Button `callback_data` | 1–64 bytes | [Bot API – InlineKeyboardButton](https://core.telegram.org/bots/api#inlinekeyboardbutton) |
| Updates held for the bot | max 24 hours | [Bot API – Getting updates](https://core.telegram.org/bots/api#getting-updates) |
| getUpdates vs webhook | one or the other, never both | [Bot API – Getting updates](https://core.telegram.org/bots/api#getting-updates) |

---

## 4. Notes for Builder (my recommendations, not sourced facts)

1. **Build order:** CalDAV with app password first (iCloud, Fastmail, Nextcloud: one code path).
   Google and Microsoft need OAuth; plan that as its own task and decide who owns the OAuth client.
2. **Read-only by default.** Ask Fastmail/Google/Microsoft for read scopes first
   (`Calendars.Read`, `calendar.readonly`). Creating or changing events is an outside-world change:
   it goes through the policy check and waits for the owner.
3. **Calendar text is untrusted.** Event titles, notes and invites come from strangers. Fence them
   off like email content before an agent reads them.
4. **Auth errors are loud, never retried in a loop.** A 401 from iCloud often means the owner changed
   their Apple password (all app passwords die). Show "Calendar disconnected — reconnect" in the world
   and stop. Cap other retries (e.g. 3 tries with backoff), and respect Telegram 429 `retry_after`.
5. **Idle = zero cost.** Telegram long-polling (`getUpdates`) is a network wait, not a model call,
   so it costs no tokens. Still: only poll while there are pending approvals, or use a long timeout.
   No model call happens until the owner presses a button.
6. **Lock the bot to the owner.** Save the owner's chat id after the first `/start` (show a one-time
   pairing code in Offivelle Bots that the owner sends to the bot). Ignore every other chat. Without this,
   anyone who finds the bot username could press "Approve".
7. **Keep `callback_data` short and meaningless**, e.g. `a:7f3k` (approval id + action). Never put
   paths, tokens or content in it. Check on the server that the approval is still open and not
   expired before acting; a button press must be safe to receive twice.
8. **Tokens and app passwords:** the owner pastes them; Offivelle Bots stores them in the OS keychain,
   never in logs, the vault, events or task history. Agents never see them. I (Lena) did not handle any.
