# Signing in safely

A bot can sign in to a website for you without ever seeing your username or password. The bot asks, you say yes, and Offivelle Bots types the login into the page itself.

Before a bot can do this, you must save the login and allow that bot to use it. See [Saved logins](saved-logins.html).

## What happens, step by step

1. The bot opens the site's sign-in page in its own computer's browser. It must use one tab only. If it has several tabs open, the sign-in is refused.
2. The bot looks at the page, then asks to sign in. It names the saved login and points to the username box and the password box. It never types the password, and it never needs to ask you for it.
3. **The first time**, you get a request: "Sign in to *site* with *login name*". You can approve it once, deny it, or choose **Always allow**. With "Always allow", this bot signs in with this login from then on without asking. See [Approvals](approvals.html).
4. Offivelle Bots checks the page (see the next section). If every check passes, it types the username, then the password, with the browser's own typing action. The bot may ask it to press Enter afterwards to send the form.
5. The bot gets a fresh look at the page, so it can see whether the sign-in worked. Your username and password are replaced there by `••••••`.

## The checks before anything is typed

The app looks at the page itself. It does not trust what the bot says about it.

- **Right site only.** The page's real address must be the saved login's own site. `www.` and the bare name count as the same. A subdomain, a different port, a lookalike name or an `http://` page is refused.
- **Right boxes.** The password goes only into a real password box, and the username only into a plain text, email or phone box. Both boxes must be in the page itself, on the same site, and not inside an embedded frame, because a frame may belong to another site.
- **Still the right page.** The address is checked again just before the password is typed. If the page moved on, nothing is typed.

If a check fails, the bot gets a plain error, for example that the page is another site than the login's site. Nothing is typed.

## What a bot can and can not do

A bot **can**:

- sign in to the sites you saved a login for, if you allowed that bot to use that login and it has its own computer;
- see the login's name, the site and the first letters of the username, so it knows which login to pick;
- see the page after the sign-in.

A bot **can not**:

- read the username or password, in the tool's answer or anywhere else;
- use a login on another site, or a login you did not allow it to use;
- sign in when the saved logins are locked, or when the kill switch is on (see [The kill switch](kill-switch.html)).

The app also removes your saved values from the things bots see and send. If a page shows them back (for example "Welcome dana@example.com"), the bot sees `••••••` instead. The same cleaning is applied to logs and outgoing messages.

## Things to keep in mind

- After the sign-in, the bot's browser is signed in to that account. The bot can then do what the site lets that account do. Give a bot only the logins it needs. Use accounts with limited rights where you can.
- The tool types a username and a password and nothing more. It does not enter codes that a site sends to your phone or email as a second step.
- A bot's clicks and typing in its own computer may need your OK, depending on how you set that bot's computer. See [Bot computers](bot-computers.html) and [Risky actions](risky-actions.html).
- Passwords are encrypted on your computer. See [Saved logins](saved-logins.html) for how.
