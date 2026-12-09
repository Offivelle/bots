# What the Map is good for: a measurement

Measured on 2026-11-16 with the real Claude Code (2.1.322) on the maker's Mac, using
`e2e/tools/map-bench.ts` in a throwaway world. "Cost" is what the CLI itself reports for a turn
(it counts every kind of token). On a subscription no money is charged; the figure only shows
how much of the plan a turn uses.

## In short

- **For a bot looking through its own files, the Map saves nothing.** Plain search (Grep) is
  already cheap and exact, and a bot that asked the Map usually checked the answer with a search
  anyway. Five questions cost about 17% more with the Map than without, with the same answers.
- **For what a colleague made, the Map is the difference between an answer and none.** A bot
  cannot open another bot's folder. Asked about a colleague's project, it answered both
  questions correctly with the Map (same cost as a search), and could answer neither without it.
- So the app does **not** claim that the Map saves plan usage. What it is for: knowing what
  others made, for which task, and how things hang together, and the picture of all that for
  the owner.
- A real code parser (instead of the simple spelling rules the Map reads code with today) would
  not change either result, so it is not built for the launch.

## 1. A bot and its own project

A project of 66 files in the bot's own folder; five questions, each in a fresh conversation,
asked once with the Map's tools and once without.

| Question | With the Map: cost, tool calls, time, right? | Without: cost, tool calls, time, right? |
|---|---|---|
| Which file defines `applyDiscount`, and which files use that file? | $0.1232, 3, 10 s, yes | $0.1077, 2, 8 s, yes |
| Which pages load `cart.js`? | $0.0392, 3, 11 s, yes | $0.0225, 2, 9 s, yes |
| Where is the class `Inventory` defined, and what does that file import? | $0.0313, 4, 11 s, yes | $0.0204, 2, 8 s, yes |
| Through which files is `checkout.html` connected to `catalog.js`? | $0.0368, 2, 8 s, yes | $0.0445, 3, 12 s, yes |
| How much does the discount code WELCOME take off? | $0.0160, 1, 4 s, yes | $0.0158, 1, 4 s, yes |
| **All five** | **$0.2465, 13, 44 s, 5/5** | **$0.2109, 10, 40 s, 5/5** |

Tools used, per question (with · without):

1. map_find, map_explain, Grep · Grep, Grep
2. Grep, Grep, Grep · Grep, Grep
3. map_find, Grep, Grep, Grep · Grep, Read
4. map_path, Grep · Glob, Read, Grep
5. Grep · Grep

The Map only came out ahead on the "how are these two connected" question (4). The first turn
of each run costs more than the others because the conversation's instructions are read in for
the first time; that is the same with and without the Map.

## 2. A bot asked about a colleague's project

The same project, in Sam's folder. The CEO, who cannot open that folder, was asked the first two
questions ("without giving anyone a task").

| Question | With the Map | Without |
|---|---|---|
| Which file defines `applyDiscount`, and which files use it? | $0.1373, 2 tool calls, 7 s, right | $0.1349, 2 tool calls, 9 s, **could not answer** |
| Which pages load `cart.js`? | $0.0332, 3 tool calls, 11 s, right | $0.0278, 2 tool calls, 10 s, **could not answer** |

Without the Map the CEO said, correctly, that its file tools only reach its own folder. The only
other way to find out would have been to give Sam a task and wait for the report.

## What follows for the app

- Bots are told to use the Map for what is outside their own folder and for how things are
  connected (who made what, for which task, what uses what), and to search their own files
  directly.
- The Map panel says what it shows; it makes no promise about saving plan usage.
- Limits of this measurement: one model, one small project, seven questions, one run each. A much
  larger project, or a bot whose files don't fit a quick search, may behave differently; measure
  again before changing these words.
