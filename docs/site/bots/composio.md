# Composio

Composio is an outside service that connects your bots to hundreds of apps, such as Gmail, Google Calendar, Slack, Notion and GitHub. You use your own free Composio account. You paste one key into Offivelle Bots, and then you connect each app with one click.

## Whose account is it?

Yours. Offivelle Bots has no Composio account of its own and does not run one for you. Each person makes their own account at [dashboard.composio.dev](https://dashboard.composio.dev). No card is needed.

- The key stays on your computer. Your bots never see it.
- The sign-ins to your apps are kept in your Composio account. You can remove them there at any time.
- Composio is optional. [Email](email.html), [Telegram](telegram.html) and the [Library](library.html) work without it.

> **Know this before you start:** everything your bots send to these apps, and read from them, passes through Composio's servers. If that is not acceptable for some data, use a direct connection instead (for example [Email](email.html)).

The app shows this note on the card: free for up to 10,000 actions a month. That limit is Composio's own and was checked on 2026-11-16. It can change, so look at Composio's pricing page for the current numbers.

## Connect Composio

1. Make a free account at [dashboard.composio.dev](https://dashboard.composio.dev).
2. In Composio, open **Settings → Sessions & API Key** and press **Copy**. The key starts with `ck_`.
3. In Offivelle Bots, open **Apps & connectors** and press the **Composio** card.
4. Paste the key in **Your Composio key** and press **Connect**.

The app checks the key first. If Composio does not accept it, the app tells you to copy it again. If your key starts with `uak_`, it is a key for Composio's command line, and the app asks for the `ck_` key instead.

A project key from Composio's project settings also works. Most people use the `ck_` key, because a free account has one.

## Connect an app

What you see depends on your key.

**With a `ck_` key (the usual case).** You choose your apps in your Composio account. In Offivelle Bots, open **Settings** next to Composio and press **Open my Composio account**. Connect Gmail, Slack or any other app there. Every bot allowed to use Composio can then work in it.

**With a project key.** Offivelle Bots shows the list "Apps through Composio". Use the search box ("Search apps (Gmail, Slack, Google Sheets…)") and press **Connect** next to an app. Its sign-in page opens in a new tab. When you finish, the app shows **connected**. Some apps say "Ready, no sign-in needed". To remove one, press **Disconnect** on it.

Bots cannot connect apps themselves. If a bot needs an app that is not connected yet, it tells you to connect it.

## What bots may do through Composio

Bots get a small set of Composio tools: find the right action, read its details, and run actions.

- **Reading runs by itself.** Searching for actions and reading their details need no question. An action counts as reading only when its name says it only looks: for example `GMAIL_FETCH_EMAILS`.
- **Everything else asks you first.** Offivelle Bots reads the names of the actions in each call. `GMAIL_SEND_EMAIL` is a change, so it comes to [Approvals](approvals.html) with the action named, such as "Gmail: send email". If the app cannot tell, it asks. Actions with delete, remove, trash, cancel, refund, pay or charge in the name are marked as able to delete.
- **Some Composio tools are hidden from bots completely:** running code on Composio's computers, sending raw requests, managing your sign-ins, sending feedback to Composio, and managing skills there. Bots cannot use them at all.

You can change the rule for each tool in **Settings** (Runs on its own, Asks you first, Off), and choose who may use Composio. See [Connecting apps](connecting-apps.html#settings). After a bot has read outside content (an email, a web page), actions always ask. See [Prompt injection](prompt-injection.html).

## One Composio key per company project

If you run [several companies](companies-and-projects.html), each project has its own Composio connection and key. A project's bots cannot use another project's apps.

## Disconnect

Press **Settings** next to Composio, then **Disconnect**. Bots lose the tools and the key is deleted from this computer. Your sign-ins in the Composio account stay there until you remove them in Composio.
