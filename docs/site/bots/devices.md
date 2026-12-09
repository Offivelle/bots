# Your signed-in devices

Every phone or other browser that you signed in away from your computer has its own key. You can see them all, and sign any of them out, in Settings → Phone.

The list is called **Signed in away from this Mac**.

## What the list shows

For each phone or browser:

- its name, taken from the browser, for example "iPhone · Safari" or "Android · Chrome";
- a **This one** tag, if it is the device you are using now;
- how it connected: **Wi-Fi**, **Tailscale** or **Another network**;
- when it signed in, and when it was last seen.

A device marked "signed in before this update" signed in with your computer's main key, before phones had their own keys. It gets its own key the next time it connects.

People you invited and a linked Telegram chat appear in the same list. See [Inviting people](team-members.html) and [Telegram](telegram.html).

## Remove one device

Press **Sign out** next to it. Its key stops working at once. To use it again, the device must sign in again with a new QR code. See [Your team on your phone](phone.html).

Do this first if you lose a phone.

## Sign out everything

**Sign out all other devices** signs out every phone and browser, after you confirm. Each one signs in again with a new QR code.

- Pressed on your computer: all phones and browsers go. Your computer, Telegram and the people you invited stay.
- Pressed on a phone: all except that phone.

After this, a phone that still holds your computer's main key can no longer sign itself in. It needs a new QR code too.

## Rules the app follows

- A new key is made for each device. Your computer keeps only a scrambled copy (a hash) of each key.
- A key not used for 30 days stops working.
- At most 30 devices can be signed in at once. When there are more, the one unused for longest goes first.
- A QR code works once, for 10 minutes.

The list updates by itself, so a phone that has just scanned the code shows up within a few seconds.
