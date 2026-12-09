# Your team on your phone

You can open Offivelle Bots on your phone, at home on your Wi-Fi or from anywhere through Tailscale. The phone shows the same office and chat, and you can answer requests from it.

![The phone window](/docs/img/phone-panel.webp)

Your team still runs on your computer. The computer must be on, with the app open, for the phone to reach it. Everything is in Settings → Phone.

## Two ways to connect

| | At home, on Wi-Fi | Anywhere, with Tailscale |
|---|---|---|
| Works | Only on the same Wi-Fi as your computer | From any network |
| Address | Plain `http://` | Secure `https://` |
| Install as an app | No | Yes |
| Notifications | No | Yes |

### Anywhere, with Tailscale

[Tailscale](https://tailscale.com) is a free app that links your own devices privately. Offivelle Bots gets an address that only your devices can reach.

1. Install Tailscale on your computer and on your phone, and sign in to the same account on both. Settings → Phone has a **Download** button if it is missing.
2. In Settings → Phone, under **Anywhere, with Tailscale**, switch on **Secure access**. If Tailscale is not signed in, the app asks you to open it and sign in, then press **Check again**.
3. A QR code appears. Scan it with your phone's camera, with Tailscale on in the phone too.
4. Install it. On iPhone: Share → Add to Home Screen. On Android: the menu (three dots) → Install app.
5. Open it from the home screen. Then, on the phone, go to Settings → Phone and press **Turn on** next to **Notifications on this device**.

Notifications need the secure address. On iPhone they also need the app to be opened from the home screen.

### At home, on Wi-Fi

Switch on **On this Wi-Fi** under **At home, on Wi-Fi**. The app shows the addresses of your computer on the home network and a QR code. It is fine for a quick look. The phone cannot install it as an app or get notifications, because the address is not secure.

If you run the app from its source code, this switch is off and the page tells you the command to use instead.

## How the phone signs in

The QR code holds a one-time code. It works once, within 10 minutes. The phone then gets its **own key**, and it shows up in the list of signed-in devices. It never receives your computer's own key.

> **Tip:** Show the QR code only to yourself. Anyone who scans it within 10 minutes can sign in.

You can sign a phone out at any time, and a key that is not used for 30 days stops working. See [Devices](devices.html).

## What a phone can and can not do

A phone can stop work, answer requests, chat with your bots and give them tasks. Risky requests still wait for a confirm on your computer. See [Phone approvals](phone-approvals.html).

A phone cannot do the things that open up your computer or change how your company works. These stay on the computer: terminals, AI keys, inviting people, backups, setup, company settings such as budgets, hiring and changing bots, installing, and apps and their keys. The phone's Phone safety settings can only be changed on the computer too. So a lost phone cannot turn them off.

## Without any of this

Telegram also works for requests and questions, with none of the setup above. See [Telegram](telegram.html).
