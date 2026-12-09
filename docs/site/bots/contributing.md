# Contributing

This page says how to help with Offivelle Bots: how to report something, what a change needs before it is merged, and the rules about code style, translations and art. The repository's own `CONTRIBUTING.md` says the same in short.

## Report a bug or an idea

- **In the app:** Help → "Report a problem" or "Send an idea". The app shows exactly what it would send before you send it.
- **In the repository:** open an issue and pick "Bug report" or "Idea". For a bug, say what you did, what you expected and what happened. A screenshot helps most.
- **Never** paste keys, passwords or sign-in links into an issue.

## Report a security problem

Do not open a public issue. Use the repository's **Security** tab and choose **Report a vulnerability**. Only the maintainers can read it. `SECURITY.md` lists what counts: for example an agent acting without the approval the app promises, text from outside steering an agent past the checks, a Library item leaving its safety box, or the app reading or sending sign-in files. Please give the maintainers a fair chance to fix it before you publish details.

## Get set up

See [Build from source](build-from-source.html) for Node, pnpm, `pnpm install` and `pnpm start`. See [Architecture](architecture.html) to find your way around.

## Before you open a pull request

Run both commands, and make sure both pass.

```sh
pnpm check
pnpm e2e
```

Then, in the pull request, fill in the template (`.github/pull_request_template.md`): what changes for the person who uses the app, and how you checked it. The checklist asks for:

- `pnpm check` and `pnpm e2e` pass
- a test covers the change (a bug fix has a test that fails without the fix)
- new texts on screen go through `t('…')`, and `pnpm i18n` was run
- nothing new leaves the computer without the owner's OK, or `docs/privacy.md` says what and why

GitHub Actions (`.github/workflows/ci.yml`) also runs these on every pull request, plus a build of the web app, the demo and the website, and a check that nothing private is in the public export. The click-through job runs only when the repository is public.

## What reviewers look for

- **A test with every fix.** Unit tests are Vitest files named `*.test.ts`, next to the code. Click-through tests are Playwright files in `e2e/`.
- **Plain words on screen.** No raw error text, file paths or developer terms in what the app shows.
- **Nothing leaves the computer by itself.** Anything that sends, pays, publishes or deletes waits for the owner.
- **The app never touches sign-ins.** It starts the official `claude` and `codex` programs. It never reads, stores or forwards their login files or tokens. `pnpm assets:check` also looks for code that does.
- **Tools from outside run in a box.** Library tools and programs run in the safety box, or not at all.
- **Small changes.** One subject per pull request. Internal names (`@offivelle/*`, `OFFIVELLE_*`, `~/.offivelle`) stay as they are.

## Code style

The repository uses [Biome](https://biomejs.dev) for formatting and linting. The settings are in `biome.json`: two spaces, single quotes, semicolons, lines up to 110 characters.

```sh
pnpm lint
pnpm exec biome check --write .
```

The first command checks. The second fixes what Biome can fix. Types are checked with `pnpm typecheck`. TypeScript runs directly with `tsx`, so imports use the `.ts` extension.

## Translations

The app's screen is in 11 languages: English plus ten others (Arabic, German, Spanish, French, Hindi, Indonesian, Japanese, Portuguese, Russian and Chinese). The files are in `apps/web/src/i18n/`:

- `keys.json`: every text the app shows, sorted. It is made for you.
- `locales/<code>.json`: one file per language, `{ "English text": "translation" }`.

The English text stays in the code. Wrap each text you show in `t()`:

```ts
t('Talk to {name}', { name })
tp(n, '{n} task', '{n} tasks')
```

Call `t()` where the text is shown (inside a component), not at the top of a module. For texts in module-level lists use `tx('…')`. A text that is not translated yet shows in English.

```sh
pnpm i18n
pnpm i18n --check
pnpm i18n --missing de
```

- `pnpm i18n` rebuilds `keys.json` and prints what each language still lacks. Run it after you add or change a text.
- `pnpm i18n --check` changes nothing. It fails if `keys.json` is out of date, a language misses a text, or a translation lost a `{placeholder}`. `pnpm check` and CI run it.
- `pnpm i18n --missing <code>` writes `missing-<code>.json`: the texts to translate for that language.

## Art and licences

The code is Apache-2.0. The art (textures, sky, furniture, people, icons) comes from other authors under their own licences. `ASSETS.md` lists every source. `assets-src/assets.manifest.json` and `assets-src/assets.lock.json` pin each file by checksum.

`pnpm assets:check` is part of `pnpm check`. It fails if:

- a third-party file is not CC0-1.0 or MIT, or is not pinned by sha256
- a source on the deny list is used (for example Mixamo, Sketchfab and Ready Player Me)
- a shipped asset is not in the manifest, or `ASSETS.md` does not credit its source

If you add art, add it to the manifest and to `ASSETS.md` in the same pull request.

## Library items

To add a built-in Library item, see [Library format](library-format.html). Sign it with your own key. Only Offivelle Bots' own key makes an item official.

## Licence

By sending a pull request you agree that your contribution is under [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0), like the rest of the code.
