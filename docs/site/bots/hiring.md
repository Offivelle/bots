# Hiring a bot

You add bots to your company by hiring them into a department. You can hire a bot yourself, or let the CEO ask you to approve a hire.

## Departments and positions

A **department** is a team of bots with a room of its own. A **position** is a role in a department, such as "Content Writer" or "Software Engineer". Each position comes with standing instructions for that role.

The app has these departments, with their positions:

| Department | Positions |
|---|---|
| Executive Office | Chief Executive Officer, Chief Operating Officer, Chief of Staff, Executive Assistant |
| HR & People | HR Manager, Recruiter, People Operations Specialist |
| Finance & Accounting | Chief Financial Officer, Accountant, Bookkeeper, Financial Analyst |
| Legal & Compliance | General Counsel, Contract Specialist, Compliance Officer |
| Engineering | Software Engineer, Code Reviewer, QA Tester, DevOps Engineer, Security Engineer |
| Product | Product Manager, UX Designer, UX Researcher |
| Design & Creative | Graphic Designer, Brand Designer, Presentation Designer, Video Editor |
| Marketing & Content | Content Writer, SEO Specialist, Social Media Manager, Ads Specialist, Email Marketer |
| Sales & Support | Sales Development Rep, Account Executive, Customer Support Agent, Customer Success Manager |
| Operations | Operations Manager, Project Manager, Procurement Specialist |
| Research | Market Researcher, Competitive Analyst, Research Analyst |
| Data & Analytics | Data Analyst, Data Engineer, BI Analyst |
| IT & Security | IT Administrator, Security Analyst |

A new company starts with five departments open: Executive Office, Engineering, Marketing & Content, Sales & Support and Research. Hiring into another department opens it and builds a new room for it. You can also add a department of your own with **Add department** in the room list, and then hire into it with a role you write yourself, such as "Menu planner".

There can be only one CEO.

## Hire a bot yourself

1. Press **Hire** in the top bar. The window "Hire an agent" opens.
2. Choose a **Department**. A department that is not open yet shows "new room".
3. Choose a **Position**. Each one has a one-line summary. In a department of your own, type a **Role** instead.
4. Check the **Name**. The app suggests one; the dice button suggests another.
5. Choose the **Brain**: Claude (your Claude plan), Codex (your ChatGPT plan) or Local (a free model on this computer). Brains that are not ready are greyed out, with a hint on what is missing.
6. Choose a **Look**. If you do not, the app suggests one from the name.
7. Press **Hire (name) as (position)**.

![The Hire an agent window](/docs/img/hire-dialog.webp)

The new bot gets the first free desk. A full department gets a new room. The camera flies to the new bot.

## Let the CEO hire for you

The CEO can look at the positions and ask to hire. It gives a reason, and can write standing instructions, choose the brain, model, effort and abilities for the new bot. The request shows up in **Approvals** (the top bar shows "needs you"). You see who is to be hired, the brain and abilities, the instructions written for them and the CEO's reason. Press **Approve** to hire or **Decline** to say no, and you can add a note with a decline. Nothing happens until you approve. See [Approvals](approvals.html).

## A bot's settings {#settings}

Press a bot, then the edit (pencil) button, to open its settings. Each change is saved right away.

- **Name** and **Look**.
- **Voice**: how they sound when you talk with them.
- **Brain**: Claude, Codex or Local, with a model and an effort (how hard the model thinks before answering). You can change the brain, model and effort at any time.
- **What they can do** has **Abilities** (how much the bot may do on its own, below), the folder it **Works in**, its apps, an optional computer of its own, and the list of actions you set to "Always allowed". See [Approvals](approvals.html#always).
- **Standing instructions**: added to the bot's role every time it works. They are used from its next message.

| Ability | What the bot may do |
|---|---|
| Talk & research | Read files and search the web. Changes nothing. |
| Workspace | Also writes files, only inside its own folder. |
| Full (asks you first) | Also runs commands in its folder (tests, git commits…). Anything risky waits for your approval. |

> **Tip:** Start with "Talk & research" or "Workspace" for a new bot. Raise it to "Full" only when the job needs commands.
