# Automations helper

This page is for people who write or test automation scripts. An automation is a small script that repeats work with no AI. The daemon gives every script a helper file, `offivelle.mjs`. With it a script can call connected apps and read company memory. For how owners use automations, see [Automations](automations.html).

## How a script runs

- The script is a file in the agent's own folder. A bot writes it, tries it, and proposes it. The owner approves the exact files. The daemon stores them read-only with their `sha256` and checks them before every run. If a file changes, the automation needs approval again.
- The command is one program from this list, with plain arguments: `node`, `python3`, `python`, `bash`, `sh`, `zsh`, `deno`, `bun`, `ruby`, `perl`. No `;`, `&&`, pipes or redirects. Example: `node report.mjs`.
- Each run gets a fresh folder. The approved files and `offivelle.mjs` are copied there. The script runs in a safety box: it writes only in that folder, cannot read logins, and reaches the internet only if the owner allowed it. See [Environment variables](environment-variables.html) for the one escape hatch.
- A run may take up to 10 minutes. A test may take up to 2 minutes.
- Scripts are limited to 256 KB per file and 1 MB in total.
- After 3 failures in a row, a scheduled automation pauses itself.
- Triggers: a schedule (hour, day, week, month), a file that arrives in its inbox folder, a call to its private web address (a webhook), or the owner pressing Run.

## The helper

The helper's source is a string in `apps/daemon/src/automations/helper.ts`. The daemon writes it next to the script on every run, as `offivelle.mjs`. It also writes a copy named `myworld.mjs`, for scripts written before the rename. It has two functions.

```js
import { tool, input } from './offivelle.mjs';

const text = await tool('stripe__list_payments', { limit: 20 });
const body = input();
```

### `tool(name, args)`

Calls one tool through the daemon's `/mcp` endpoint, as the agent who wrote the script. It returns the tool's text. It throws an error if the tool fails.

- The name of a connected app's tool looks like `<app>__<tool>`, for example `stripe__list_payments`.
- `recall` (search the company's memory) and `read_note` work the same way.
- **Reading runs at once.** Anything that changes the outside world waits for the owner and returns a "waiting" message instead of doing it.

It needs two environment variables that the daemon sets for the run: `OFFIVELLE_MCP_URL` and `OFFIVELLE_RUN_TOKEN`. Outside a daemon run it throws "Run this inside Offivelle Bots". On a Linux server, when the script has no network, it reaches the daemon through a socket file named in `OFFIVELLE_MCP_SOCKET`.

### `input()`

Returns the text of what started the run: a webhook's body, or a dropped file's content. It reads the file named in `OFFIVELLE_INPUT_FILE`. For a scheduled or manual run it returns an empty string.

### The company vault

`OFFIVELLE_VAULT` points at the company's notes folder. A script can read it (`Journal/`, `Deliverables/`, `Memory/`). It does not write there. What the script prints is saved as a note by the daemon, in the folder the automation's `saveTo` names (for example `Reports/Weekly sales {date}.md`).

## Test a script from code

An agent tries a script with the `test_automation` tool before proposing it. The daemon:

1. copies the files into a throwaway folder
2. adds the helper and, if the agent gave `input`, an `input.txt`
3. runs the command in the same box a real run uses, for up to 2 minutes
4. returns the output (up to 20,000 characters), whether it worked, how long it took, and whether the run touched outside content
5. deletes the folder. Nothing is saved.

Then `propose_automation` sends the proposal to the owner with the trigger. Both tools are defined in `apps/daemon/src/office.ts`. The logic is in `automations/manager.ts` (`test`, `propose`, the scheduler) and `automations/sandbox.ts` (the box).

From your own script, you can test most of it with plain Node: write the file, set `OFFIVELLE_INPUT_FILE` to a file you made, and call your functions. `tool()` needs a running daemon and a run token, so test the parts that call it through `test_automation`.

The unit tests for the bridge are in `apps/daemon/src/automations/bridge.test.ts`.
