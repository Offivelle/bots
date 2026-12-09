# Models and limits

Each bot has its own model and effort. This page shows how to choose them, what "Default" means, and how usage limits, API keys and the daily budget work.

## Choose a model and effort for a bot

1. Click the bot, then the pencil to edit it.
2. In **Brain**, choose the brain first (see [Choosing an AI](choosing-an-ai.html)).
3. Choose **Model**. Choose **Effort**. Each change is saved right away and used from the bot's next job.

**Effort** is how hard the model thinks before it answers. More effort usually means better answers on hard work, and more use of your plan.

### Claude

- **Default (Claude Code's choice)** uses whatever your Claude Code uses.
- **Always the newest** lists names such as Opus, Sonnet and Haiku. A name always means the newest model of that family in your Claude Code.
- **Models** and **Older models** list the exact models Claude Code offers.
- Effort levels depend on the model. Low, Medium, High, Extra high and Max appear when the model has them. A model with no effort levels (for example a light one) uses none. If you pick a level the model does not have, the app uses the nearest lower one.

### ChatGPT (Codex)

- **Default (model name)** is the model and effort set in your own Codex. If Codex no longer offers it, the app uses one it does.
- The list is what your Codex offers right now. New models appear when OpenAI publishes them.
- Effort levels come from the model; **Ultra** is only offered where the model has it.

### Local (Ollama) and Cluster

- **Best installed (tool-capable)** is the default. The app picks an installed model that can use tools. Models without tools are marked "no tools" and are never chosen by default.
- Effort has only **Default**.
- See [Ollama](ollama.html) and [Offivelle Cluster](offivelle-cluster.html).

## Usage limits of your plan

ChatGPT and Claude plans have usage limits set by OpenAI and Anthropic. The app reads how much of the plan is used and shows it in the plan meter.

- Claude: background work waits when the limit is near, and you can choose a backup brain. See [Claude](claude-plan.html#limits).
- ChatGPT: there is no backup brain. See [ChatGPT](chatgpt.html#plan-limits).

## The daily budget

The **daily budget** is a number in US dollars for one day. Where to set it:

- **Company & CEO** (from Settings → Company): **Daily budget for work agents start on their own**. Empty means no limit.
- **Settings → Brains**, at the bottom: **Daily limit, in US dollars**. 0 or empty means no limit.

What it does depends on how you pay:

- **With a plan** (the default): you pay your plan, not per use. The figure is the "API-equivalent" cost, a guide to how heavy the day was. It limits only work that bots start on their own. When it is used up, that work waits until the next day. Your own messages still go through.
- **With an API key**: it is a hard limit in real money. See below.

## Pay per use with an API key (advanced) {#api-key}

Your plan is the default and costs nothing extra. You can choose to pay per use instead, for Claude, for ChatGPT, or both. It is billed by Anthropic or OpenAI for every use, in real money. Use it only if you know you want that.

1. Open **Settings → Brains** and go to **Pay per use with an API key (advanced)**.
2. Under **Claude with a key from Anthropic** or **ChatGPT with a key from OpenAI**, paste the key in **Key** and press **Save**. The key is stored once and never shown again, only its last characters.
3. Turn on **Use the key instead of my plan**. The switch is off until a key is saved.
4. Set **Daily limit, in US dollars**.

With a key in use:

- A daily limit is **required**. Without one, bots stop with the message "An API key needs a daily budget".
- When the day's spending reaches the limit, bots stop until tomorrow. Nothing is spent beyond it.
- Bots stop with a message if the key is missing.
- Press **Remove** to delete a key. Turn the switch off to go back to your plan.

This is different from Codex being signed in with an API key by itself, which the app does not use. See [ChatGPT](chatgpt.html#api-key-sign-ins).

Spending limits across the app are explained in [Spending limits](spending-limits.html).
