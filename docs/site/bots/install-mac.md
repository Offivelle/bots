# Install Offivelle Bots on a Mac

How to download Offivelle Bots, put it in Applications and open it for the first time on a Mac.

## What you need

- A Mac with macOS 13 Ventura or later.
- Any Mac works: Apple silicon (M1, M2, M3, M4 or newer) or Intel. There is one download for each.

Not sure which Mac you have? Open the Apple menu, then **About This Mac**. "Chip: Apple M…" means Apple silicon. "Processor: Intel" means Intel.

## Install it

1. Open the [Download](/download.html) page and press **Download** under "Apple silicon" or "Intel".
2. Open the downloaded file.
3. Drag **Offivelle Bots** into **Applications**.
4. Open **Offivelle Bots** from Applications.

## Install it with one line

If you like Terminal (the Mac's text window), you can do the same in one line:

```sh
curl -fsSL https://offivelle.com/install | sh
```

It picks the right version for your Mac and checks it against its fingerprint and Apple's signature. Then it puts Offivelle Bots in Applications and opens the setup. Nothing runs as administrator. The script also adds an `offivelle` command for Terminal.

## The first time you open it

If you started the app from Downloads or straight from the disk image, it asks: "Move Offivelle Bots to your Applications folder?" Press **Move to Applications**. The app moves, then starts again from there. In Applications it can update itself. If you press **Not now**, it does not ask again.

Then the [first-run setup](first-run-setup.html) opens. It has eight steps and takes a few minutes.

## Updates

Offivelle Bots updates itself. New versions download in the background and install when you quit the app. When one is ready, the menu-bar icon shows "Restart to update", and a notification may tell you.

## The menu-bar icon

Offivelle Bots puts an icon in the menu bar. Closing the window does not stop your team: the bots keep working. The icon's menu has **Open Offivelle Bots**, **Pause all**, **Stop everything (kill switch)** and **Quit Offivelle Bots**. A number next to the icon means that many requests wait for your OK. See [Approvals](approvals.html).

## Remove it

Quit the app and drag it from Applications to the Bin, like any other app. Your data folder stays until you delete it yourself, so nothing is lost by accident.

## If something does not work

Go to [Troubleshooting](troubleshooting.html).
