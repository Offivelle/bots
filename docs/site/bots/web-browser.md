# Web browser

Bots can search the web and read pages with their AI. For pages that need JavaScript (the code that makes a modern web page work), you can give them a web browser tool. This page shows how to add it, and what it can and cannot do.

## Two things that are not the same

- **Web search and reading pages** come with ChatGPT and Claude. A bot on **Talk & research** or a higher level can use them. Local models (Ollama and Offivelle Cluster) have no web research.
- **The web browser tool** is an app you connect: **Web browser (Playwright)** in **Apps & connectors**. It gives bots a real browser on your computer, and also gives local bots the web.
- A bot can also have [a computer of its own](bot-computers.html), a separate machine with a browser that you can watch and take over.

## What the browser tool is

- A private, **headless** browser (one that works without a window), made by Microsoft: Playwright MCP.
- **Every visit starts with no logins or cookies.** It does not share your own browser's sign-ins.
- It runs on your computer. The first time it downloads the browser, which takes a few minutes.
- The app starts it with the command `npx` (a part of Node.js).

## Add it

1. Open **Settings → Company → Apps & connectors**, or the Apps dialog.
2. Find **Web browser (Playwright)** in the **Web** group.
3. Connect it. Wait while it downloads the browser the first time.
4. Choose which bots may use it. See [Connecting apps](connecting-apps.html).

## What waits for you

- Looking at pages is free.
- **Clicking and typing on websites wait for your OK.** You see them as approvals. See [Approvals](approvals.html).

## What it cannot open

It cannot open the addresses of Offivelle Bots itself or of Offivelle Cluster on your computer. The app blocks those local addresses, so a web page cannot use the browser to reach your own app. Blocked: `127.0.0.1` and `localhost` on port 7420 (Cluster), and on the ports the app uses from 7430. It also blocks service workers.

## Content from the web is not trusted

Pages can contain text that tries to give a bot orders. After a bot has read content from the web, risky actions always ask you. See [Prompt injection](prompt-injection.html).
