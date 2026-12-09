# Offivelle Bots

**A team of AI agents that does real work on your own computer — and you can watch every step.**

[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-offivelle.com-gold)](https://offivelle.com/docs/bots/index.html)
[![Download](https://img.shields.io/badge/download-Mac%20%C2%B7%20Ubuntu%20%C2%B7%20Windows%20(beta)-black)](https://offivelle.com/download.html)

**[Download](https://offivelle.com/download.html)** · [Try it in your browser](https://demo.offivelle.com) ·
[Docs](https://offivelle.com/docs/bots/index.html) · [What it does](https://offivelle.com/bots.html) ·
[Privacy](docs/privacy.md) · [Security](SECURITY.md)

![The office: a CEO and a team of bots at work](apps/site/public/media/hero.jpg)

People build websites, apps and automations with AI without reading code — and can't see what
the AI is really doing. In Offivelle Bots you run a small company of AI bots, led by a CEO bot:

- **Watch each bot work.** Every bot has a Screen: its plan as a checklist that ticks as it goes,
  each step in plain words, and the thing it is making shown live. Every job ends with a receipt
  of what changed, and one click undoes it.
- **Stay in control.** Reading runs by itself. Anything that sends, pays, publishes or deletes
  waits for your OK. One switch stops everyone.
- **Use the AI you already have.** Your own ChatGPT or Claude plan, through those companies'
  official programs (Codex, Claude Code), or free models on your own computer through
  [Ollama](https://ollama.com). ([Offivelle Cluster](https://offivelle.com/cluster.html), for
  Macs with an Apple chip, is being built.) The app never sees your password and sells no AI
  credits.
- **Keep your work at home.** Your company, files and memory stay on your computer, as plain
  notes in a folder you own. Nothing is sent to Offivelle unless you say yes
  ([exactly what](docs/privacy.md)).
- **Several companies.** Each project is a world of its own — its own team, files and memory —
  and they all keep working at once.

![A bot's Screen: its steps in plain words and the page it is making](apps/site/public/media/screen.jpg)

## Get it

**[Download Offivelle Bots](https://offivelle.com/download.html)** and open it. The first-run
setup checks your computer, connects your AI, and has your CEO do a first job in a few minutes.
Step by step: [installing](https://offivelle.com/docs/bots/install-mac.html) and
[the first-run setup](https://offivelle.com/docs/bots/first-run-setup.html).

It is free, for Mac, Ubuntu and Windows. The Windows version is a beta: new, and tried on fewer
computers than the other two.

## What your team can do

- **Talk to your CEO.** Tell it your goals; it plans, asks you to approve hires, gives work to the
  team and reports back. Or watch them in the [Chat view](https://offivelle.com/docs/bots/office-and-chat.html).
- **Connect your apps** — email, calendars, Notion, Linear, GitHub, Stripe, Slack and hundreds
  more through your own Composio account, any MCP server, and Telegram on your phone.
  [Apps and connectors](https://offivelle.com/docs/bots/connecting-apps.html).
- **Add abilities** from the Library: skills, programs and apps, each checked before it installs;
  programs run only inside a closed box. [Library](https://offivelle.com/docs/bots/library.html).
- **Repeat work with no AI:** a finished job becomes an automation that runs on a schedule, when
  a file arrives or when its web address is called. [Automations](https://offivelle.com/docs/bots/automations.html).
- **Let bots sign in without seeing your passwords**: the app types a saved login for them, only
  on its own website. [Saved logins](https://offivelle.com/docs/bots/saved-logins.html).
- **Answer from your phone**, at home or anywhere through Tailscale. [Phone](https://offivelle.com/docs/bots/phone.html).

![An approval: a risky step waits for your OK](apps/site/public/media/approval.jpg)

## Safety, in short

Risky actions wait for you; outside content (web pages, emails) is marked as untrusted before a
bot sees it; the daemon listens on this computer only and never reads, stores or proxies your
Claude or ChatGPT sign-in. There is a daily budget, a pause button and a kill switch.
More: [Safety](https://offivelle.com/docs/bots/risky-actions.html) ·
[Prompt injection](https://offivelle.com/docs/bots/prompt-injection.html) · [SECURITY.md](SECURITY.md).

## Run it from the source

You need macOS or Linux, Node ≥ 24.11, pnpm 9, and Claude Code signed in to your plan (Codex is
optional: `npm i -g @openai/codex && codex login`).

```bash
pnpm install
pnpm start               # builds the world and serves it on http://localhost:7431
pnpm offivelle open      # opens it in your browser, signed in
pnpm offivelle doctor    # checks Claude, Codex, the daemon, the vault, the build and backups
```

`pnpm dev` runs the daemon and a hot-reloading Vite server side by side. Before a pull request:
`pnpm check` and `pnpm e2e`. How it is built, the environment variables, the command-line tool and
the Library format: [the developer docs](https://offivelle.com/docs/bots/architecture.html).

## Contributing

Bug reports, ideas and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Security problems: please report them privately, as [SECURITY.md](SECURITY.md) says.
The app speaks 11 languages; translations live in `apps/web/src/i18n`.

## Licence

[Apache-2.0](LICENSE). The 3D art and other assets keep their own licences: [ASSETS.md](ASSETS.md).

Offivelle Bots is one of the [Offivelle](https://offivelle.com) apps, with
[Offivelle Cluster](https://offivelle.com/cluster.html) (free AI on your own Macs).
