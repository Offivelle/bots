# Offivelle Cluster

Offivelle Cluster is the makers' own free app for local AI on Macs with an Apple chip. Your bots can think with it, on your own Mac or on several of your Macs together. This page shows how to install it, put a model on it, and what to do when memory runs short.

## What you need

- A Mac with an Apple chip (M1 or newer) and macOS 14 (Sonoma) or newer. It does not run on Intel Macs, Windows or Ubuntu. On those computers the Offivelle Cluster card does not appear.
- Enough memory for the model. About 16 GB runs small models; 24 GB or more is better for medium ones.
- Models come from Hugging Face, so Hugging Face must be reachable from your country.

It is free and nothing leaves your Macs. As with Ollama, there is **no web research** for a bot on Cluster, and a small helper program (Codex, about 130 MB, no account) lets the model use tools.

## Found by itself

Offivelle Bots looks for Cluster on your Mac (it answers at `127.0.0.1:7420`). If it is installed and running, the **Offivelle Cluster** card shows it as found. Under **Free local AI apps on this computer** in the first-run setup you see the same: "Found, running", "Found, not running" or "Not installed".

## Install it with one click

1. Open **Settings → Brains** and click the **Offivelle Cluster** card.
2. Press **Install Offivelle Cluster (free)**. It is one click: it installs and starts by itself. It downloads about **4 GB** and takes **5 to 15 minutes**.
3. The app gets Cluster's installer from the makers' site, saves it, and runs it only when all of it arrived. It asks for no password.
4. **If Apple's Command Line Tools are missing**, Apple's own installer window opens and the setup stops. Click **Install** in that window, wait until it finishes, then press **Try again**.
5. When it is done, the card says "Offivelle Cluster is running." If it was installed but did not start, open it from its icon in the menu bar.

## Put a model on it

1. When Cluster runs but has no model, the card suggests one for your Mac's memory. These are 4-bit models from the `mlx-community` group on Hugging Face: a 4-billion-parameter model for small memory, an 8-billion one from 16 GB, a 14-billion one from 48 GB.
2. **Put it on** appears when you have more than one Mac linked. Choose which Mac gets the model. The list shows each Mac's memory and how much is free. The one with the **most free memory** comes first.
3. To use another model, open **Use a model from Hugging Face** and paste its address, or `owner/name`. It must be an **MLX** model (the format for Apple chips; most are from mlx-community). Not every model can use tools.
4. Press **Download**. Cluster downloads it itself. The app shows progress. Big models can take a long time (the app waits up to three hours).
5. When a model is there, the app asks for the helper if it is missing: **Add the helper (about 130 MB)**.
6. The card says "… is ready on …" and names the Mac.

Cluster's own window suggests more models for all your Macs.

## Choose Cluster for a bot

1. Open the bot's edit card.
2. In **Brain**, choose **Cluster**. It is greyed out until Cluster runs and has a model.
3. In **Model**, leave **Best installed (tool-capable)** or choose one. The app prefers instruction-following models of 3 to 14 billion parameters, and among equals the one on the Mac with the most free memory.

## Memory limits

A bot's instructions are long, because they include your team and company. A model needs memory for that text as well as for itself. When memory is short, Cluster **refuses the turn**, and the bot stops with this message: Offivelle Cluster doesn't have enough free memory for the model right now.

What to do:

- Close some apps on that Mac.
- Choose a smaller model, or a model on a Mac with more free memory, in the bot's settings.
- Leave room: pick a model well below your total memory.

If a model is too small, it may write its tool call as plain text instead of using the tool. The app then tells you to choose a bigger model (about 8 billion parameters or more).

## Several Macs linked by cable

Cluster can link Macs with a Thunderbolt cable, so they work as one and run models too big for one Mac. This is set up in Cluster itself, not in Offivelle Bots. The makers' site calls the fast link between Thunderbolt 4 Macs experimental. Once linked, the Macs show in **Put it on**.

## If it does not work

- "Offivelle Cluster can't be downloaded yet — it is not online": the app did not find Cluster's installer on the makers' site. Try again later. Ollama works in the meantime: see [Ollama](ollama.html).
- "Offivelle Cluster is not running": start it from its icon in the menu bar.
- "Offivelle Cluster is not running", but its icon is in the menu bar: Offivelle Bots 0.2.0 gave Cluster too little time to answer, which showed while one of your linked Macs was switched off. Update Offivelle Bots to 0.2.1 or newer: it updates itself when you quit and open it again, or press **Check for updates** in Settings (see [Settings](settings.html)). Until then, send your message again. It also helps to update Offivelle Cluster: run its install line from [offivelle.com/cluster](https://offivelle.com/cluster.html) again. Your models stay where they are.
- "Offivelle Cluster has no model yet": download one in Settings → Brains.
- To compare all choices: [Choosing an AI](choosing-an-ai.html).
