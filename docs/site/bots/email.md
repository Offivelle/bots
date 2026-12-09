# Email

Your bots can read and search your mailbox, and write draft replies. Sending an email always waits for your OK. This page shows how to connect any mailbox that works with an app password.

## What you need

- A mailbox at a provider that allows app passwords: Gmail, iCloud, Yahoo, Fastmail, Zoho and many others.
- An **app password**. This is a separate password just for one program. It is not your normal password. If someone gets it, you can remove it without changing your normal password.

> **Outlook.com, Hotmail, Live and Microsoft 365:** Microsoft ended app passwords for mail in 2024. These mailboxes cannot connect here. Connect them through [Composio](composio.html) (or Zapier) in the Apps window instead. The form says this when it sees such an address.

## Connect your mailbox

1. Open **Apps & connectors** and press **Email (any provider)**.
2. Type your **Email address**.
3. Make an app password. For Gmail, iCloud and Fastmail the form shows the steps and a button that opens the right page. For other providers it links to the provider's page when it knows it.
4. Paste the app password in **App password (not your normal password)**. Spaces do not matter.
5. Press **Connect**.

For Gmail the form warns you if the text does not look like Google's 16-letter app password. Gmail needs 2-Step Verification turned on before it offers app passwords. Work or school Google accounts may not offer them at all. Use Composio for those.

### Other providers and your own server

Offivelle Bots knows the mail servers of Gmail, iCloud, Yahoo, Fastmail and Zoho. For any other address it tries `imap.` and `smtp.` followed by the part after the @. If that does not work, open **Other provider or own server** and fill in:

- **IMAP server** and **Port** (usually 993): the server that bots read from.
- **SMTP server** and **Port** (usually 465 or 587): the server that sends.
- **Username (if not the address)**.

Your provider's help page ("IMAP settings") has these values.

## What bots can do

| Tool | What it does | Default |
|---|---|---|
| List folders | Shows the folders in the account | Runs on its own |
| Search mail | Searches by words, sender or unread; 20 results by default, at most 50 | Runs on its own |
| Read an email | Reads one email in full. It is not marked as read | Runs on its own |
| Save a draft | Puts an email in your Drafts folder. Nothing is sent to anyone | Runs on its own |
| Send an email | Sends from your account | Asks you first |
| Move an email | Moves it to another folder, for example Archive | Asks you first |

When a bot asks to send, the request comes to [Approvals](approvals.html) (and to your phone, if you set it up). You see the recipients, subject and text, and you can edit the text before you approve.

You can change any of these under **Settings** next to the Email connection, or limit which bots may use it. See [Connecting apps](connecting-apps.html#settings).

## Emails are outside content

Anyone can write you an email, so a bot treats what it reads there with care. Leave **This is my own data** off for email. After a bot has read an email, every action that changes something asks you first, even if you set it to run on its own. [Prompt injection](prompt-injection.html) explains why.

## If it stops working

- Changing your normal password can remove app passwords. Make a new one and use **Reconnect / refresh tools**.
- To take access away, remove the app password at your provider, or press **Disconnect** here. Disconnect deletes the saved password from this computer.
- Each [company project](companies-and-projects.html) keeps its own connections.
