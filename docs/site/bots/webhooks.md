# Webhooks

A webhook is a web address. When something sends a request to it, an automation runs. This lets another program on your computer start an automation, and hand it some data to work on.

An automation that starts this way is set up when a bot proposes it with "a web address is called" as its trigger. See [Automations](automations.html).

## Find the address

1. Open **Automations** in the top bar.
2. Press **Script** under the automation you want. (Only an automation approved with this trigger has an address.)
3. Under the script you see "Its private web address (POST)". Press **Copy**.

The address looks like this:

```
http://127.0.0.1:<port>/v1/hooks/<automation id>/<secret>
```

The last part is a long random secret made for this one automation.

## Call it

Send a **POST** request to the address. The body you send (up to 1 MB) is given to the script as its input file. It is also given on standard input.

```sh
curl -X POST -d "hello" "<the address you copied>"
```

The answer is `202 {"started": true}`. This only means the run began. The result comes the same way as for other runs: a note in your company memory, and a message if you chose one.

Things to know:

- The address begins with `127.0.0.1`, which means "this computer". Programs on this computer can call it. Offivelle Bots does not open your computer to the internet. If you want a service on the internet to call it, you must arrange that yourself, and you must understand the risk first.
- The automation must be **On**. If it is paused, or the secret is wrong, the answer is "not found".
- Only one run of an automation happens at a time. A second call while it runs fails.
- While the [kill switch](kill-switch.html) is on, calls do not run anything.

## Keep it secret

The secret in the address is the only key. Anyone who has the whole address can start the automation.

- Do not paste the address in chats, emails, screenshots or public code.
- Only people who can see the Automations window can read it.
- A webhook automation runs only the script you approved. A caller cannot change the script. The caller can change only the input.
- If an address leaks, press **Delete** on the automation and ask a bot to propose a new one. A new automation has a new secret.

> **Not yet:** there is no button to make a new secret for an automation that already exists.
