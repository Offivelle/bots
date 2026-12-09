# Importing your ChatGPT and Claude chats

You can bring over what ChatGPT or Claude knows about you, using the data export each of them sends on request. You see everything first and tick what comes over. Nothing is saved before you press the button.

![Bring what your other AI knows: the import window](/docs/img/import-panel.webp)

## Get the export

- **ChatGPT**: Settings → Data controls → Export data.
- **Claude**: Settings → Privacy → Export data.

Each one sends you an email with a link to a .zip file. Download it. Do not unzip it. Both companies can change how their exports look, so if it does not work, tell us in [Report a problem](report-a-problem.html).

## Bring it in

1. In Offivelle Bots, open Settings → **Company** → **Bring what your other AI knows**.
2. Drop the .zip on the box, or choose it.
3. Wait while it is read. Big files can take a while.
4. Choose **Whose personality**: the bot that gets the manner you asked for. The default is your CEO.
5. Tick the pieces you want. Press **Read it** under a piece to see its text.
6. Press **Bring over** with the number of things you ticked.

The result screen tells you what changed, with buttons to read the brief or open company memory.

A browser can upload a file up to 100 MB. A bigger export must be opened in the desktop app, which reads the file where it is, without uploading it.

## What you can find in it

| Piece | Where it goes |
|---|---|
| **How you asked ChatGPT or Claude to answer** | Added to the chosen bot's instructions, as a marked block. |
| **What you told ChatGPT or Claude about yourself** | Added to your company brief, as a marked block. |
| **What ChatGPT or Claude remembered about you** | A note in company memory, in `Memory/From ChatGPT` or `Memory/From Claude`. |
| **Whole conversations** | Each one you tick becomes a note in `Memory/From <app>/Conversations`. |
| **Claude projects: instructions and files** | Notes in company memory. They start unticked. |

Some details:

- Only the newest 200 conversations are listed. The app tells you how many older ones are not.
- Each conversation is cut short if it is very long, and the note says so.
- All conversations start unticked, because most of them are not something your team needs. Tick only the ones your team should know.
- The other pieces start ticked, unless the app saw a reason for care.
- If you bring the same export again, the marked blocks in the instructions and the brief are replaced, not added twice.
- A bot's instructions can hold only 6000 characters. If the text is longer, it is shortened.
- The import never changes your name or the bot's name unless there is a name in the export and you tick the box for it.

## What the app does to protect you

- Anything that looks like a key or a password is taken out, and the piece says how many.
- Text that tries to give an agent orders is flagged, and that piece starts unticked. Read it before you tick it.
- Files with keys or logins are never opened.
- The export is read on your computer. The upload is kept in a temporary file in the app's folder only while it is read, and then deleted.

> **Tip:** What you bring over becomes company memory your bots can read. It may be sent to the AI your bots think with while they work. Tick only what you want your team to know, and be careful with chats about other people.

## Related pages

- [Importing from other apps](import-other-apps.html)
- [Vault and memory](vault-and-memory.html)
