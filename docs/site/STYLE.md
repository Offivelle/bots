# How the Offivelle Bots docs are written

The docs are for the owner of an AI company in Offivelle Bots: usually someone who builds apps,
websites and automations with AI but does not code. The developer pages ("For developers") are
for people who do.

## Truth first

- Every sentence must be true of the code as it is in this repository today. Read the code before
  you describe a screen, a button, a setting or a limit. Use the button and screen names exactly
  as the app shows them (the English text in apps/web/src, and apps/web/src/i18n/keys.json).
- Never invent a feature, a button, a number, a price or a date. If you are not sure, leave it
  out, or say what the app does in more general words that are still true.
- Things that are not finished: say so plainly ("not yet"), or leave them out.
- No marketing words ("powerful", "seamless", "revolutionary"). No promises about the future.

## Words

- Short sentences, plain words, written to "you". Many readers are not native English speakers.
- Say what to do, step by step, then what happens. Numbered steps for things done in order.
- Name things the way the app does: "Settings → Brains", "the CEO", "Library", "Hands".
- "Offivelle Bots" in full the first time on a page; "the app" after that is fine.
- Explain any word a non-coder may not know the first time it appears on a page, in a few words.
- Mac, Windows and Ubuntu: say when something differs. Keyboard shortcuts: "⌘" on a Mac, "Ctrl"
  on Windows and Ubuntu.

## Format (the website shows only this part of Markdown)

- The first line is the page title: `# Title` (one per page). Then one short paragraph that says
  what the page is about (it is also the page's summary in search).
- Headings: `## Section` and `### Smaller`. A heading may carry its own anchor:
  `## The office is slow {#slow-office}`; otherwise the anchor is made from its words.
- Paragraphs, `-` lists, `1.` numbered lists (an item may go on, on lines indented by two spaces),
  tables (`| a | b |` with a `|---|---|` line), **bold**, `code`.
- Links: to another docs page `[Claude](claude.html)` or `[the kill switch](kill-switch.html#pause)`;
  to the website `[Download](/download.html)`; to the web `[Ollama](https://ollama.com)`.
- A note: a line starting with `> ` (several in a row make one note): `> **Tip:** …`.
- Commands someone types: a fenced block with `sh` after the three backticks; it gets a Copy
  button. Other code (JSON, TypeScript): fenced with its language name, or none.
- Pictures: `![What it shows](/docs/img/<name>.png)`, only for pictures that exist in
  docs/site/img. Do not add pictures yourself: list the ones a page needs in
  docs/site/shots-needed/<your part>.md instead (page, file name, what the picture must show).
- No HTML, no other Markdown (no blockquote nesting, no footnotes, no inline images in lists).

## Length

Most pages: 300–900 words. Say what the reader needs; leave out the rest.
