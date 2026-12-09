# Companies and projects

In the Mac app you can run more than one company, and more than one project in a company. Every project is a complete world of its own. This page shows how to add and open them.

> **Note:** This is only in the Mac app. The Windows and Ubuntu apps show one company.

## What a project is

A **company** holds one or more **projects**. Every project is its own complete world:

- its own team and CEO,
- its own files and memory, and its own company vault (see [Vault and memory](vault-and-memory.html)),
- its own connected apps, chats, approvals and automations,
- its own ports, and its own first-run setup.

Projects do not share a team or memory. A bot in one project cannot see the other project. Use a project for a separate business, a client, or any work you want to keep apart.

The world that was on your Mac before you added anything stays exactly as it was. It becomes the first project of your first company, named **Main**. Nothing of it moves or is renamed.

## The switcher

Click the **company name at the top-left**. The list of companies and projects opens.

- Each company is a heading, with its projects under it.
- A dot and a word show each project's state: nothing for a project that is running, or "starting", "paused", "stopped — see the log", "can't be opened", "open in another copy". See [Pausing projects](pausing-projects.html).
- The project on screen is marked.
- Click a project to open it. If it was paused, it starts first. The window shows "Starting your world" until the project answers (up to 90 seconds), then opens it.
- **Pause** and **Resume** buttons are next to the other projects. See [Pausing projects](pausing-projects.html).
- **Edit company & CEO** opens the settings of the project on screen.

Press Esc, or click anywhere else, to close it.

Once you have more than one project, the title at the top-left shows the company name and, under it, the project's name.

## Add a project to a company

1. Click the company name at the top-left.
2. Under the company, press **+ Add a project**.
3. Type the **Project name** (up to 60 characters) and press **Add**.

A company cannot have two projects with the same name.

## Add a company

1. Click the company name at the top-left.
2. At the bottom, press **+ Add a company**.
3. Type the **Company name**. In **First project**, type a name, or leave it empty to get **Main**.
4. Press **Add the company**.

## What happens when you add one

The app makes a data folder for the new project, and a vault of its own: a folder named like "Offivelle Vault – Company – Project", next to your other vaults, never inside another vault. It starts a daemon (the background program that runs a world) for it, and shows it in the window.

A new project starts with **its own first-run setup**: you meet its CEO, choose its brain, and connect its apps, like the first time. See [First-run setup](first-run-setup.html). Your answers about usage counts and crash reports are copied to it, because they hold for the whole app. Your ChatGPT and Claude sign-ins are shared. See [Pausing projects](pausing-projects.html#shared).

A company's name is shared by all its projects. If you rename the company in Company & CEO, its other projects get the new name.

## The menu bar list

When you have more than one project, the Mac's menu bar menu for Offivelle Bots lists your companies and their projects. A check mark shows the one on screen.

- Click a project, then **Open** to show it. The window comes forward.
- The same submenu has **Pause this project** or **Resume this project**.
- **Add a company or project…** opens the window with the switcher open.

With only one project, the menu has just **Add a company or project…**.
