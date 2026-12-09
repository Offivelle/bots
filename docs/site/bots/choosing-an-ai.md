# Choosing an AI

Your bots need an AI to think with. Offivelle Bots does not sell you one: it uses an AI you already have, or a free one that runs on your own computer. This page shows the four choices side by side.

![Settings → Brains: the four brains and their state](/docs/img/brains-panel.webp)

## The four choices

| | ChatGPT | Claude | Ollama | Offivelle Cluster |
|---|---|---|---|---|
| What you need | A paid ChatGPT plan (Plus, Pro or Business) | A paid Claude plan (Pro or Max) | The free Ollama app and a model | A Mac with an Apple chip |
| Extra cost | None. It uses your plan. | None. It uses your plan. | None | None |
| Where it runs | OpenAI's servers | Anthropic's servers | Your computer | Your Mac, or several of your Macs |
| Web research | Yes | Yes | No | No |
| Stays on your computers | No | No | Yes | Yes |
| Speed | Set by the AI company | Set by the AI company | Depends on your computer | Depends on your Mac |

Details for each: [ChatGPT](chatgpt.html), [Claude](claude-plan.html), [Ollama](ollama.html), [Offivelle Cluster](offivelle-cluster.html).

## What each choice can and cannot do

- **ChatGPT and Claude** are the strongest choices. Your bots can search the web and read pages. Your work is sent to OpenAI or Anthropic, under your own account.
- **Free local models** (Ollama and Offivelle Cluster) keep everything on your own computers and cost nothing. They are slower and less capable. A bot on a local model has **no web research**. Not every model can use tools, and a bot needs tools to write files and do real work, so the app only picks models that can.
- A local model also needs a small helper program (OpenAI's open-source Codex, about 130 MB). It needs no account and sends nothing out. The app offers to add it when you set up a local brain.
- The free local choices work best on a computer with a lot of memory. The app checks your computer and tells you if local AI will be slow ("Too slow on this computer — choose ChatGPT or Claude.").

## Where to set it up {#where-to-set-it-up}

1. Open **Settings → Brains**. (You also see it in the first-run setup.)
2. Click a card: ChatGPT, Claude, Ollama or Offivelle Cluster. Offivelle Cluster only appears on a Mac with an Apple chip.
3. Follow the steps on the card. A card shows a green **Ready** mark when that AI works.
4. For ChatGPT and Claude, press **Test it**. The app asks one tiny question to see that the AI really answers. It uses a few words of your plan. It tells you how many seconds the answer took, or what went wrong.

Under the cards, **Your computer and the free models that fit it** opens the device check. It shows which free models your computer can run.

## Mix brains: one bot, one AI {#mix-brains}

Each bot has its own brain. You can have the CEO think with Claude, a researcher use ChatGPT, and a helper use a free local model.

1. Click the bot, then the pencil to edit it.
2. In the **Brain** section, choose **Claude**, **Codex** (your ChatGPT plan), **Local** (Ollama) or **Cluster** (Offivelle Cluster).
3. A choice is greyed out when that AI is not ready yet. Set it up in Settings → Brains first.

Choose the model and the effort in the same place. See [Models and limits](models-and-limits.html).

## If your Claude plan runs out

You can name a backup brain, so work does not stop. See [Claude](claude-plan.html#limits).

## Which one should I pick?

- You pay for ChatGPT or Claude already: use that one. It is the simplest and the strongest.
- You want to pay nothing and keep everything private: use Ollama, or Offivelle Cluster if you have a Mac with an Apple chip. Expect slower, simpler work and no web research.
- You are unsure: connect one paid plan for the CEO and add a free local model for simple bots later.

> **Tip:** Your sign-in always stays with the AI company. Offivelle Bots never sees your password. See [Signing in safely](signing-in-safely.html).
