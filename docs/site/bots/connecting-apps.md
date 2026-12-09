# Connecting apps

Your bots can work inside the apps your company already uses: your email, your calendar, Notion, GitHub, Stripe and more. You connect each app once in the **Apps & connectors** window. This page explains how that window works, the three ways to connect, and what bots may do with a connected app.

![The Apps & connectors window](/docs/img/apps-panel.webp)

## Open the Apps window

In the top bar of Offivelle Bots, press the **Apps & connectors** button. The window shows:

- **Connected (n)**: the apps you have already linked, each with a status dot and a **Settings** button.
- A search box: "Search apps (email, Notion, GitHub, payments…)".
- All the apps you can add, in groups such as Email & calendar, Docs & projects, Team chat, Payments & shop, Developers and Thousands of apps.

Press a card to connect that app. A connected app shows a **connected** badge on its card.

The list grows over time. These are the groups you will find today:

| Group | Examples |
|---|---|
| Your phone | [Telegram](telegram.html) |
| Email & calendar | [Email](email.html), [Calendar](calendar.html), Calendly |
| Docs & projects | Notion, Linear, Jira & Confluence, Airtable, Todoist, monday.com |
| Team chat | Slack |
| Customers & support | Intercom |
| Payments & shop | Stripe, PayPal, Square, Shopify |
| Marketing & design | Klaviyo, Canva |
| Websites | Wix, Webflow |
| Developers | GitHub, Sentry, Cloudflare, Supabase, Netlify, Hugging Face |
| Thousands of apps | Zapier, [Composio](composio.html) |
| Web | A private web browser (Playwright) |
| MCP servers | Any other MCP server |

## Three ways to connect

### 1. Sign in with the app

Most apps work like "Sign in with Google". You press **Sign in to** the app. A new browser tab opens on the app's own page. You sign in there and allow Offivelle Bots. The window then says "Finish signing in in the new tab" and updates by itself when you are done.

Offivelle Bots never sees your password for the app. Some apps do not let a new program sign in this way (Slack is one). For those, the form has a part called "Your own app" or "Use my own app keys". You make a small app in that service's developer settings and paste its Client ID and secret. The form shows the steps and the address to use.

### 2. Paste a key

Some apps want a key (also called a token): a long secret text the app gives you. GitHub (a "fine-grained personal access token") and Zapier (a connection token) work this way. The form has a link to the page where you create the key. Email, Calendar, Shopify and Composio also use forms, with an app password or a key.

### 3. Paste an MCP server address

MCP is a common way for an AI to talk to an app. Many services publish an "MCP server" at a web address. If your app is not in the list, choose **MCP server (web address)**, give it a name, and paste the address. Leave the key empty to sign in with the browser, or paste the key the service gave you.

There is also **MCP server (program on this Mac)**. It runs a program on your own computer. The program has the same rights as you do, so add only programs you trust.

## What bots can do with a connected app

When you connect an app, its actions appear as tools your bots can use. The rules are the same for every app:

- **Looking runs by itself.** Reading, searching and listing need no question.
- **Anything that sends, posts, pays or deletes asks you first.** The request comes to [Approvals](approvals.html), or to your phone if you set that up. You see exactly what would be sent, and you can change the text before you approve.
- **After a bot has read outside content in the same turn** (an email, a web page), the app always asks, even for actions that would otherwise run by themselves. See [Prompt injection](prompt-injection.html).
- Your bots never hold your keys. Keys are kept in an owner-only file on your computer. Offivelle Bots uses them for the bots and does not show them to anyone.

## Settings for each connection {#settings}

Press **Settings** next to a connected app. You can choose:

- **Who can use it**: **Every agent**, or **Only:** the bots you tick.
- **Which brains**: Claude, ChatGPT (Codex) or Local models. A bot on a brain you leave out does not get the app's tools.
- **This is my own data**: tick this only for places where nobody but you writes, such as your own notes. Leave it off for email, chat, the web and anything other people write.
- **Tools**: each tool is marked **reads**, **changes things**, **can delete** or **only in your account**. For each one you choose **Runs on its own**, **Asks you first** or **Off**. Tools that only read start on "Runs on its own". Others start on "Asks you first".
- **Reconnect / refresh tools** and **Disconnect**. Disconnect removes the app's tools from your bots and deletes its keys from this computer.

If an app's sign-in runs out, its status says needs sign-in, and a **Sign in** or **Try again** button appears next to it.

## Each company project has its own apps

If you run [several companies](companies-and-projects.html), each project keeps its own connections and keys. Connecting Gmail in one project does not connect it in another.
