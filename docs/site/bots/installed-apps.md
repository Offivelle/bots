# Library apps

Some Library items are full apps with their own window: a whiteboard, spreadsheet-style tables, a private GitHub, a PDF studio, an automations builder. They run on your computer and stop by themselves when nobody uses them.

Today's apps include Excalidraw (whiteboard), Baserow (tables), Gitea (a private GitHub), Stirling-PDF (PDF tools) and n8n (automations). The Library's **Apps** tab shows the current list.

## Open an app

1. Install it from the **Apps** tab of the [Library](library.html). Read the sheet first, as for everything in the Library.
2. On the Installed tab, press the app and then **Open**.

In the desktop app, it opens in **its own window**. If you use Offivelle Bots in a browser, it opens in a new tab. The first start of a big app can take minutes.

The app's page is reachable only from your computer (address 127.0.0.1). Other websites cannot reach it, and it never sees your Offivelle Bots sign-in.

## How it runs

There are two ways, and the sheet says which one an app uses.

- **Directly, in a box.** The app's own program runs in the same closed safety box as installed tools. It changes only its own folder and cannot see your logins or other files.
- **In a container.** Bigger apps (with a database inside) run in their own small Linux machine. This uses Apple's free **container** tool. It needs a **Mac with Apple silicon and macOS 26 or later**. If the tool is not there, the sheet says "installing it asks for your Mac password once". Offivelle Bots checks Apple's signature, and macOS itself asks for the password: Offivelle Bots never sees it. On other computers, such an app cannot run.

The image of a container app is pinned to one exact version, so you never get a newer one by surprise. The sheet shows how much memory it may use.

The safety box exists on Mac and Ubuntu, not on Windows. See [Programs](programs.html#where).

## What "internet" means for an app

Under **Settings**, the **Internet** switch decides whether the app may reach the internet.

- **Off (the usual start):** the app stays on your computer. In its window, it cannot load anything from other websites.
- **On:** the app may reach the internet. The sheet warns: what you or bots put in it can leave this computer. n8n, for example, says it uses the internet.

You can turn it off later in its settings.

## Apps stop when nobody uses them

An app runs only while you or a bot use it. If nobody does, it stops after a set number of minutes (the sheet says how many, usually 30 or 60). An open window keeps it going. In **Its window**, the status says "Running on this Mac" or "Stopped — it starts when you open it". Press **Stop now** to stop it yourself. Opening it again starts it.

## Bots using an app

Bots use an app only through its own tools, with a limited account. In the app's page, under **Agents**: make a key in the app (a limited account is best), paste it, and press **Save the key**. Bots then get the app's tools. Your rules apply to every call, and every use is logged. Some apps are for you only, and bots cannot use them.

## Data and removing

Each app keeps its data in its own folder. Before every update, a copy is made, and it is put back if the new version does not start. **Remove** keeps your data. **Remove it with its data** deletes it too.
