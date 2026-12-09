/**
 * Does asking the Map save anything? The same questions about the same project, asked of a real
 * agent twice: once with the Map's tools, once without (it then has to look through the files).
 * Each question starts a fresh conversation. What is compared: what the turn cost (as the CLI
 * itself reports it), how many tool calls it took, how long, and whether the answer was right.
 *
 *   pnpm exec tsx e2e/tools/map-bench.ts [out.md]
 *
 * Uses the real Claude Code on this computer (about ten short turns of the owner's plan) in a
 * throwaway world.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { startWorld } from '../harness.ts';

/** A small shop project: pages, shared styles, and modules that use each other. */
function project(): Record<string, string> {
  const files: Record<string, string> = {
    'shop/index.html':
      '<link rel="stylesheet" href="css/base.css"><h1>Northwind Coffee</h1><script type="module" src="js/home.js"></script>',
    'shop/menu.html':
      '<link rel="stylesheet" href="css/base.css"><link rel="stylesheet" href="css/menu.css"><h1>Our coffees</h1><script type="module" src="js/menu.js"></script>',
    'shop/cart.html':
      '<link rel="stylesheet" href="css/base.css"><h1>Your cart</h1><script type="module" src="js/cart.js"></script>',
    'shop/checkout.html':
      '<link rel="stylesheet" href="css/base.css"><h1>Checkout</h1><script type="module" src="js/checkout.js"></script>',
    'shop/css/base.css': 'body { font-family: Georgia, serif; background: #fbf5ec; }',
    'shop/css/menu.css': '@import "base.css";\n.coffee { border: 1px solid #c8843f; }',
    'shop/js/home.js':
      "import { featured } from './lib/catalog.js';\nexport function showFeatured() { return featured(); }",
    'shop/js/menu.js':
      "import { all } from './lib/catalog.js';\nimport { format } from './lib/money.js';\nexport function renderMenu() { return all().map((c) => format(c.price)); }",
    'shop/js/cart.js':
      "import { total } from './lib/prices.js';\nimport { format } from './lib/money.js';\nimport { load } from './lib/storage.js';\nexport function renderCart() { return format(total(load())); }",
    'shop/js/checkout.js':
      "import { total, applyDiscount } from './lib/prices.js';\nimport { load, clear } from './lib/storage.js';\nimport { send } from './lib/orders.js';\nexport function pay(code) { const due = applyDiscount(total(load()), code); send(due); clear(); return due; }",
    'shop/js/lib/catalog.js':
      "export const COFFEES = [{ name: 'House Blend', price: 12 }, { name: 'Morning Sun', price: 14 }, { name: 'Dark Harbor', price: 15 }];\nexport function all() { return COFFEES; }\nexport function featured() { return COFFEES[1]; }",
    'shop/js/lib/prices.js':
      "import { COFFEES } from './catalog.js';\nimport { Inventory } from './inventory.js';\nexport function total(items) { return items.reduce((sum, i) => sum + i.price * i.count, 0); }\nexport function applyDiscount(amount, code) {\n  if (code === 'WELCOME') return amount * 0.85;\n  if (code === 'FRIENDS') return amount * 0.9;\n  return amount;\n}\nexport const stock = new Inventory(COFFEES);",
    'shop/js/lib/inventory.js':
      "import { log } from './log.js';\nexport class Inventory {\n  constructor(items) { this.items = items; log('inventory ready'); }\n  has(name) { return this.items.some((i) => i.name === name); }\n}",
    'shop/js/lib/money.js': "export function format(amount) { return '$' + amount.toFixed(2); }",
    'shop/js/lib/storage.js':
      "export function load() { return JSON.parse(localStorage.getItem('cart') ?? '[]'); }\nexport function clear() { localStorage.removeItem('cart'); }",
    'shop/js/lib/orders.js':
      "import { log } from './log.js';\nexport function send(amount) { log('order ' + amount); return true; }",
    'shop/js/lib/log.js': 'export function log(line) { console.log(line); }',
    'shop/README.md': '# Northwind Coffee shop\n\nFour pages, shared styles, and small modules in js/lib.',
  };
  // Padding, as a real project has: files that have nothing to do with the questions.
  for (let n = 1; n <= 24; n += 1) {
    files[`shop/js/widgets/widget${n}.js`] =
      `import { log } from '../lib/log.js';\nexport function widget${n}() { log('widget ${n}'); return ${n}; }`;
    files[`shop/notes/day${n}.md`] = `# Day ${n}\n\nRoasted ${n * 3} kg. Nothing unusual.`;
  }
  return files;
}

const QUESTIONS: Array<{ ask: string; want: RegExp[] }> = [
  {
    ask: 'In the shop project in your folder: which file defines the function applyDiscount, and which files use that file? File names only.',
    want: [/prices\.js/, /cart\.js/, /checkout\.js/],
  },
  {
    ask: 'In the shop project in your folder: which pages load cart.js? File names only.',
    want: [/cart\.html/],
  },
  {
    ask: 'In the shop project in your folder: where is the class Inventory defined, and what does that file itself import? File names only.',
    want: [/inventory\.js/, /log\.js/],
  },
  {
    ask: 'In the shop project in your folder: through which files is checkout.html connected to catalog.js? Give the chain of file names.',
    want: [/checkout\.js/, /prices\.js/],
  },
  {
    ask: 'In the shop project in your folder: how much does the discount code WELCOME take off? One short sentence.',
    want: [/15\s?%|0\.85|85\s?%/],
  },
];

interface Turn {
  cost: number;
  out: number;
  ms: number;
  tools: string[];
  right: boolean;
  answer: string;
}

/** `who`: the agent whose folder holds the project (`sam`), or the CEO, who cannot open that folder. */
async function run(mode: 'on' | 'off', who: 'sam' | 'ceo' = 'sam'): Promise<Turn[]> {
  const world = await startWorld({ realClis: true, env: { OFFIVELLE_MAP: mode } });
  const turns: Turn[] = [];
  try {
    await world.setUpCompany();
    const sam = await world.call<{ id: string }>('POST', '/v1/agents', {
      name: 'Sam',
      departmentId: 'engineering',
      positionId: 'software-engineer',
      provider: 'claude',
    });
    const folder = join(world.home, 'workspaces', sam.id);
    for (const [path, text] of Object.entries(project())) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    }
    type Ev = {
      kind: string;
      tool?: { name: string };
      metrics?: { costUsd?: number; outTok?: number; durationMs?: number };
      data?: { chat?: { from?: string; content?: string } };
    };
    // The CEO cannot open Sam's folder: for it, the Map is the only way to know what is in there.
    const asked = who === 'ceo' ? 'ceo' : sam.id;
    const questions =
      who === 'ceo'
        ? QUESTIONS.slice(0, 2).map((q) => ({
            ...q,
            ask: q.ask.replace(
              'In the shop project in your folder:',
              'Sam has a shop project in his folder. Without giving anyone a task:',
            ),
          }))
        : QUESTIONS;
    const story = `/v1/agents/${asked}/story`;
    for (const q of questions) {
      await world.call('POST', `/v1/agents/${asked}/reset`);
      const before = (await world.call<{ events: Ev[] }>('GET', story)).events.length;
      await world.call('POST', `/v1/agents/${asked}/chat`, { content: q.ask });
      const t0 = Date.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, 2500));
        const { busy } = await world.call<{ busy: boolean }>('GET', story);
        if (!busy || Date.now() - t0 > 4 * 60_000) break;
      }
      const fresh = (await world.call<{ events: Ev[] }>('GET', story)).events.slice(before);
      const usage = fresh.filter((e) => e.kind === 'usage').at(-1)?.metrics ?? {};
      const answer = fresh
        .filter((e) => e.kind === 'message' && e.data?.chat?.from === 'agent')
        .map((e) => e.data?.chat?.content ?? '')
        .join(' ');
      turns.push({
        cost: usage.costUsd ?? 0,
        out: usage.outTok ?? 0,
        ms: usage.durationMs ?? Date.now() - t0,
        tools: fresh
          .filter((e) => e.kind === 'tool.started')
          .map((e) => (e.tool?.name ?? '').replace(/^mcp__(offivelle|myworld)__/, '')),
        right: q.want.every((w) => w.test(answer)),
        answer: answer.replace(/\s+/g, ' ').slice(0, 220),
      });
      console.log(
        `[map ${mode}, asking ${who}] ${turns.length}/${questions.length} ${turns.at(-1)?.right ? 'right' : 'WRONG'} $${turns.at(-1)?.cost.toFixed(4)} tools: ${turns.at(-1)?.tools.join(', ') || 'none'}`,
      );
    }
  } finally {
    await world.stop();
  }
  return turns;
}

if (process.argv[3] === 'colleague') {
  // Only the second part: the CEO is asked about Sam's files.
  const on = await run('on', 'ceo');
  const off = await run('off', 'ceo');
  const cell = (t: Turn) =>
    `$${t.cost.toFixed(4)}, ${t.tools.length} tool calls (${t.tools.join(', ') || 'none'}), ${(t.ms / 1000).toFixed(0)} s, ${t.right ? 'right' : 'not answered'}`;
  const part = on
    .map((t, i) => {
      const o = off[i] as Turn;
      return [
        `${i + 1}. with the Map: ${cell(t)}`,
        `   without: ${cell(o)}`,
        `   answer without: ${o.answer}`,
      ].join('\n');
    })
    .join('\n');
  console.log(`\n${part}`);
  if (process.argv[2]) writeFileSync(process.argv[2], part);
  process.exit(0);
}

const withMap = await run('on');
const without = await run('off');
const sum = (t: Turn[], f: (x: Turn) => number) => t.reduce((a, x) => a + f(x), 0);
const lines = [
  '# Does the Map save anything? A measurement',
  '',
  `Measured ${new Date().toISOString().slice(0, 10)} with the real Claude Code on the maker's Mac (\`e2e/tools/map-bench.ts\`).`,
  `A project of ${Object.keys(project()).length} files in the agent's own folder; five questions, each in a fresh conversation,`,
  'asked once with the Map\'s tools and once without. "Cost" is what the CLI reports for the turn (it counts',
  'every kind of token); on a subscription no money is charged, the figure only shows how much of the plan a turn uses.',
  '',
  '| Question | With the Map: cost, tool calls, time, right? | Without: cost, tool calls, time, right? |',
  '|---|---|---|',
  ...QUESTIONS.map((q, i) => {
    const a = withMap[i] as Turn;
    const b = without[i] as Turn;
    const cell = (t: Turn) =>
      `$${t.cost.toFixed(4)}, ${t.tools.length}, ${(t.ms / 1000).toFixed(0)} s, ${t.right ? 'yes' : 'no'}`;
    return `| ${q.ask.replace('In the shop project in your folder: ', '').slice(0, 70)} | ${cell(a)} | ${cell(b)} |`;
  }),
  `| **All five** | **$${sum(withMap, (t) => t.cost).toFixed(4)}, ${sum(withMap, (t) => t.tools.length)}, ${(sum(withMap, (t) => t.ms) / 1000).toFixed(0)} s, ${withMap.filter((t) => t.right).length}/5** | **$${sum(without, (t) => t.cost).toFixed(4)}, ${sum(without, (t) => t.tools.length)}, ${(sum(without, (t) => t.ms) / 1000).toFixed(0)} s, ${without.filter((t) => t.right).length}/5** |`,
  '',
  '## Which tools each run used',
  '',
  ...QUESTIONS.map(
    (_, i) =>
      `${i + 1}. with: ${withMap[i]?.tools.join(', ') || 'none'} · without: ${without[i]?.tools.join(', ') || 'none'}`,
  ),
  '',
];
const text = lines.join('\n');
console.log(`\n${text}`);
if (process.argv[2]) writeFileSync(process.argv[2], text);
