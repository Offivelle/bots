# Ollama

Ollama is a free app that runs AI models on your own computer. Your bots can think with it for no cost, and nothing leaves your computer. This page shows how to set it up and what it cannot do.

## What to expect

- It is free and private. A model is a one-time download.
- It is slower than ChatGPT or Claude, and the answers are simpler.
- **No web research.** A bot on a local model cannot search the web. If you connect the [web browser](web-browser.html), local bots can open pages through it.
- The model must be able to **use tools** (a tool is how a bot writes a file or does a real job). A model without tools can only talk, so a team on it would look like it does nothing. The app only picks models that can use tools, and marks others "no tools".
- A small **helper** program is needed (OpenAI's open-source Codex, about 130 MB). It needs no account, it is free, and nothing leaves your computer.

## Set it up

1. Open **Settings → Brains** and click the **Ollama** card.
2. Offivelle Bots does not install Ollama for you. Press **Get Ollama (free)**, install it from ollama.com, and open it. The card notices by itself.
3. The app checks your computer. It suggests the best model that fits: for example "For your computer (16 GB memory) the best fit is …". It may add how many words a second to expect. Without a device check it falls back to a size by memory: a small model for under 16 GB, an 8-billion-parameter model for 16 GB or more, a 20-billion one for 32 GB or more.
4. Press **Download it**. The app shows the size and progress.
5. When the model is downloaded, the app asks for the helper: press **Add the helper (about 130 MB)**.
6. The card says "… is ready on this computer."

If your computer is too weak, the card says so: "Local AI will be slow on this computer. ChatGPT or Claude will work much better."

## Choose another model

- **From the list:** under the suggestion, **Or choose another model that fits this computer** lists models that fit and can use tools, with their size and speed.
- **From Hugging Face:** open **Use a model from Hugging Face** and paste its address on huggingface.co, or `owner/name`. It must be a **GGUF** model (a common file format for local models). Add `:Q4_K_M` at the end to choose a size. The app turns it into `hf.co/owner/repo:tag`. Not every model can use tools, so check before you rely on one.
- **Per bot:** in a bot's edit card, **Brain → Local**, then **Model**. **Best installed (tool-capable)** is the default. See [Models and limits](models-and-limits.html).

## If it does not work

- "Ollama is not running": open the Ollama app.
- "The local models on this computer can't use tools": download one that can.
- "There isn't enough free memory": close some apps, or pick a smaller model for that bot.
- The model wrote its tool call out as text: it is too small for your team's work. Choose a bigger one (about 8 billion parameters or more).

On a Mac with an Apple chip you can also use [Offivelle Cluster](offivelle-cluster.html), the makers' own local AI app. To compare all four choices, see [Choosing an AI](choosing-an-ai.html).
