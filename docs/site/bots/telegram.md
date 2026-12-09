# Telegram

Telegram puts your company on your phone. Approvals arrive with Approve and Decline buttons, bots can ask you questions, and you can check status or stop everything from anywhere. You make the Telegram bot yourself, so it belongs only to you.

Offivelle Bots only calls out to Telegram. Nothing on your computer is opened to the internet.

## Make your bot

You need the Telegram app on your phone and a Telegram account.

1. In Telegram, open **@BotFather** (Telegram's own bot for making bots) and send `/newbot`.
2. Pick any name, and a username that ends in `bot`.
3. BotFather replies with a **token**, a long text like `123456789:AAH…`. Copy it.

## Connect it

1. In Offivelle Bots, open **Apps & connectors** and press **Telegram**.
2. Paste the token in **Bot token** and press **Connect**. The button works once the token looks right.
3. The window says "Bot … is ready" and shows a QR code and an **Open in Telegram** button. Open the link on your phone and tap **Start**.
4. The window says "Waiting for your phone…" and then updates by itself. When it is linked, your bot sends a message in the chat.

The link works **once**, for **15 minutes**. If it runs out, press **New link**. Only a private chat that uses the current one-time code can pair. After pairing, the bot listens to your chat only and ignores everyone else.

The token stays on your computer.

## What you get on your phone

- **Approvals** with **Approve** and **Decline** buttons. When the request can be allowed for good, there is also **Always allow**. If the request needs more than a tap, the message says to confirm it on the computer.
- Approvals older than 12 hours are not approved from the phone. They keep waiting: send `/approvals` to see them again, or decide in the app. See [Phone approvals](phone-approvals.html).
- **Questions from bots.** Reply to a bot's message to answer it. Write `/to Name message` to talk to a specific bot. Other messages go to the CEO.
- **Photos and files** (up to 10 MB each). Add a caption to say what they are for.
- **Voice notes.** A voice note is turned into words on your computer, and the bot gets the words, like a typed message. The words are sent back to you so a misheard word is caught. The first time, the computer downloads a speech helper of about 600 MB. If it cannot do that, the bot asks you to type instead.
- **Commands:** `/status` (what everyone is doing), `/approvals` (everything waiting), `/pause` and `/resume` (background work), `/stop` (the [kill switch](kill-switch.html), with a button to confirm), `/help`.

## What Telegram shows

Telegram's servers can read bot chats. They are not end-to-end encrypted. You choose how much goes through Telegram, under **Telegram shows** in Settings → Phone or in the Telegram window:

- **Everything**: commands, emails, notes and replies, like the app.
- **Titles only**: short lines, no commands, emails or notes.
- **Only "something is waiting"**: no work details. You can still decline from Telegram, but you cannot approve. You open Offivelle Bots to see the details.

You can change this only on the computer, not from the phone. See [Phone](phone.html).

## One bot per company

A Telegram bot can be read by only one program at a time. If you run [several companies](companies-and-projects.html), each one needs its own bot: make a new one with BotFather for each.

If two companies use the same bot, Telegram refuses the second reader. After three tries the app stops and says: "Another program reads this Telegram bot (another company on this computer, perhaps). Each company needs its own bot — make a new one with BotFather and connect it here."

If Telegram says the token is no longer valid, the app tells you to connect again.

## Disconnect

Open **Apps & connectors**, press **Telegram**, then **Disconnect**.
