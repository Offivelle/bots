/**
 * The web demo's sample day — `pnpm demo:day` → apps/web/src/demo/day.json
 *
 * A made-up company (Northwind Coffee, a small roaster with an online shop) and one working day
 * of its Offivelle Bots team, written as the same events the daemon logs. It is built with the
 * daemon's own code (seed, hiring) in a throwaway folder, so the demo replays exactly what the
 * real app would show. Never anyone's real data: the demo says it's a sample company.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Activity, AgentEvent, Approval, NewAgentEvent, Task } from '@offivelle/protocol';
import { createAgent, seedCompany, updateAgent, updateCompany } from '../../apps/daemon/src/company.ts';
import { EventLog } from '../../apps/daemon/src/event-log.ts';
import { Hub } from '../../apps/daemon/src/hub.ts';
import { REPO_ROOT } from '../../packages/runtime/src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'offivelle-demo-'));
process.env.OFFIVELLE_HOME = dir;
const log = new EventLog(join(dir, 'world.db'));
const hub = new Hub();

// ── The company and its team (before the day starts) ────────────────────
seedCompany(log, hub);
updateCompany(log, hub, {
  name: 'Northwind Coffee',
  mission: 'A small-batch coffee roaster with an online shop and a few wholesale cafés.',
  onboarded: true,
});
updateAgent(log, hub, 'ceo', { name: 'Mia', appearance: 'Business_Female_02' });
// Each with a look that fits their name (otherwise looks are picked at random).
const hire = (name: string, departmentId: string, positionId: string, appearance: string) =>
  createAgent(log, hub, { name, departmentId, positionId, provider: 'claude', appearance }).id;
const leo = hire('Leo', 'research', 'market-researcher', 'Business_Male_03');
const ava = hire('Ava', 'marketing', 'content-writer', 'Female_Adult_01');
const sam = hire('Sam', 'engineering', 'software-engineer', 'Male_Adult_03');
const noor = hire('Noor', 'sales', 'support-agent', 'Business_Female_03');
const setupUntil = log.seq;

// ── The day (9:00 → 17:00) ────────────────────────────────────────────────
const day = new Date(2026, 9, 6);
const at = (hm: string, plusSec = 0) => {
  const [h = 0, m = 0] = hm.split(':').map(Number);
  return day.getTime() + ((h * 60 + m) * 60 + plusSec) * 1000;
};
const add = (e: NewAgentEvent, ts: number): AgentEvent => log.append({ ...e, ts });
const name = (id: string) => log.state.agents[id]?.name ?? id;

function say(agentId: string, content: string, ts: number, ask = false) {
  add(
    {
      source: 'claude_stream',
      kind: 'message',
      agentId,
      text: content.slice(0, 300),
      data: { chat: { from: 'agent', content }, ...(ask ? { ask: true } : {}) },
    },
    ts,
  );
}

function owner(agentId: string, content: string, ts: number) {
  add(
    { source: 'user', kind: 'message', agentId, text: content, data: { chat: { from: 'owner', content } } },
    ts,
  );
}

let taskN = 0;
const tasks = new Map<string, Task>();
function task(assigneeId: string, title: string, createdBy: string, ts: number, detail?: string): string {
  const id = `t${++taskN}`;
  const t: Task = {
    id,
    title,
    ...(detail ? { detail } : {}),
    assigneeId,
    createdBy,
    status: 'queued',
    createdAt: ts,
    updatedAt: ts,
  };
  tasks.set(id, t);
  // Worded like the daemon's own task updates (office.ts).
  add(
    {
      source: 'daemon',
      kind: 'task.state',
      agentId: assigneeId,
      taskId: id,
      text: `${createdBy === 'owner' ? 'the owner' : name(createdBy)} → ${name(assigneeId)}: ${title}`,
      data: { task: t },
    },
    ts,
  );
  if (createdBy !== 'owner') {
    add(
      {
        source: 'daemon',
        kind: 'message',
        agentId: assigneeId,
        taskId: id,
        text: `Task from ${name(createdBy)}: ${title}`,
        data: {
          chat: {
            from: 'colleague',
            name: name(createdBy),
            content: `📋 **${title}**${detail ? `\n\n${detail}` : ''}`,
          },
        },
      },
      ts + 1000,
    );
  }
  return id;
}

function taskState(id: string, patch: Partial<Task>, ts: number) {
  const t = { ...(tasks.get(id) as Task), ...patch, updatedAt: ts };
  tasks.set(id, t);
  const text =
    t.status === 'done'
      ? `${name(t.assigneeId)} finished “${t.title}”`
      : t.status === 'failed'
        ? `${name(t.assigneeId)} couldn't finish “${t.title}”`
        : undefined;
  add(
    {
      source: 'daemon',
      kind: 'task.state',
      agentId: t.assigneeId,
      taskId: id,
      ...(text ? { text } : {}),
      data: { task: t },
    },
    ts,
  );
}

type Step = {
  tool: string;
  activity: Activity;
  summary: string;
  /** Seconds the step takes. */
  secs: number;
  lines?: [number, number];
  error?: boolean;
};

/** The files each person has written so far today (a first write makes a file, later ones change it). */
const written = new Map<string, Set<string>>();

/**
 * One turn of work: thinking, tools one after another, then (maybe) a reply. Returns when it ends.
 * With `plan`, the agent's own checklist is shown on its Screen and ticks as the steps go by; a
 * turn that wrote files ends with a receipt of what changed, as in the real app.
 */
function turn(
  agentId: string,
  start: number,
  steps: Step[],
  reply?: { text: string; ask?: boolean },
  plan?: string[],
): number {
  let ts = start;
  add({ source: 'claude_stream', kind: 'turn.started', agentId }, ts);
  ts += 4000;
  let ticked = -1;
  const tick = (done: number, at: number) => {
    if (!plan || done === ticked) return;
    ticked = done;
    add(
      {
        source: 'claude_stream',
        kind: 'plan',
        agentId,
        data: {
          plan: plan.map((text, i) => ({ text, state: i < done ? 'done' : i === done ? 'doing' : 'todo' })),
        },
      },
      at,
    );
  };
  tick(0, ts - 1000);
  const mine = written.get(agentId) ?? new Set<string>();
  written.set(agentId, mine);
  const created: string[] = [];
  const changed: string[] = [];
  steps.forEach((s, i) => {
    const tool = { name: s.tool, useId: `${agentId}-${start}-${i}`, summary: s.summary };
    add({ source: 'claude_stream', kind: 'tool.started', agentId, activity: s.activity, tool }, ts);
    ts += s.secs * 1000;
    add(
      {
        source: 'claude_stream',
        kind: 'tool.finished',
        agentId,
        activity: s.activity,
        tool,
        outcome: s.error ? 'error' : 'ok',
        ...(s.lines ? { metrics: { linesAdded: s.lines[0], linesRemoved: s.lines[1] } } : {}),
      },
      ts,
    );
    if (!s.error && ['Write', 'Edit'].includes(s.tool)) {
      const list = s.tool === 'Write' && !mine.has(s.summary) ? created : changed;
      if (!created.includes(s.summary) && !list.includes(s.summary)) list.push(s.summary);
      mine.add(s.summary);
    }
    // The plan moves on as the steps do (the last point is ticked when the turn ends).
    if (plan) tick(Math.min(plan.length - 1, Math.floor(((i + 1) * plan.length) / steps.length)), ts + 500);
    ts += 3000;
  });
  if (plan) tick(plan.length, ts - 500);
  if (created.length + changed.length > 0) {
    add(
      {
        source: 'daemon',
        kind: 'receipt',
        agentId,
        data: {
          receipt: {
            runId: `${agentId}-${start}`,
            created,
            changed,
            removed: [],
            total: created.length + changed.length,
          },
        },
      },
      ts,
    );
  }
  if (reply) say(agentId, reply.text, ts + 200, reply.ask);
  ts += 1500;
  add({ source: 'claude_stream', kind: 'turn.ended', agentId }, ts + 500);
  return ts + 500;
}

let approvalN = 0;
/**
 * An agent waits at the front desk for the owner's OK, then carries on. `plain` is what it means
 * for the business, in the owner's words (the request's title: in the app, on the phone and on the
 * website); `summary` is exactly what would run, shown under it in the app; `said` is the agent's
 * own words about it.
 */
function approval(
  agentId: string,
  ask: { summary: string; plain: string; why: string; said: string; signature?: string },
  from: number,
  decided: number,
): number {
  const id = `a${++approvalN}`;
  const tool = {
    name: 'Bash',
    useId: `${agentId}-ok-${id}`,
    summary: ask.summary,
    risk: 'external' as const,
  };
  const base: Approval = {
    id,
    kind: 'tool',
    requestedBy: agentId,
    title: `${name(agentId)} wants to ${ask.plain}`,
    reason: ask.said,
    tool: {
      name: 'Bash',
      summary: ask.summary,
      risk: 'external',
      why: ask.why,
      ...(ask.signature ? { signature: ask.signature } : {}),
    },
    status: 'pending',
    createdAt: from,
  };
  add({ source: 'daemon', kind: 'tool.started', agentId, activity: 'wait', tool }, from);
  add({ source: 'daemon', kind: 'approval.created', agentId, data: { approval: base } }, from + 500);
  add(
    {
      source: 'user',
      kind: 'approval.resolved',
      agentId,
      data: { approval: { ...base, status: 'approved', decidedAt: decided, decidedBy: 'owner' } },
    },
    decided,
  );
  add(
    { source: 'claude_stream', kind: 'tool.finished', agentId, activity: 'git', tool, outcome: 'ok' },
    decided + 8000,
  );
  add({ source: 'claude_stream', kind: 'turn.ended', agentId }, decided + 9000);
  return decided + 10_000;
}

// 9:00 — the owner asks; the CEO plans and hands out the work.
owner('ceo', 'Good morning! Let’s get the Autumn Blend launch ready for Friday.', at('9:00'));
let t = turn(
  'ceo',
  at('9:00', 20),
  [
    { tool: 'Read', activity: 'read', summary: 'company/brief.md', secs: 6 },
    { tool: 'Read', activity: 'read', summary: 'vault/launches/spring-2026.md', secs: 8 },
    { tool: 'mcp__offivelle__assign_task', activity: 'delegate', summary: 'Leo: price check', secs: 4 },
    {
      tool: 'mcp__offivelle__assign_task',
      activity: 'delegate',
      summary: 'Ava: launch post and email',
      secs: 4,
    },
    { tool: 'mcp__offivelle__assign_task', activity: 'delegate', summary: 'Sam: shop page', secs: 4 },
    { tool: 'mcp__offivelle__assign_task', activity: 'delegate', summary: 'Noor: customer emails', secs: 4 },
  ],
  {
    text: 'Morning! I split it up: **Leo** checks what other roasters charge, **Ava** writes the launch post and the email, **Sam** puts the blend on the shop, and **Noor** answers this week’s customer emails. I’ll check in at lunch.',
  },
);
const tPrice = task(leo, 'Check autumn blend prices at 8 other roasters', 'ceo', at('9:02'));
const tPost = task(ava, 'Write the Autumn Blend launch post and email', 'ceo', at('9:02', 30));
const tShop = task(sam, 'Add the Autumn Blend to the online shop', 'ceo', at('9:03'));
const tMail = task(noor, 'Answer this week’s customer emails', 'ceo', at('9:03', 30));

// Leo: research on the web.
taskState(tPrice, { status: 'running' }, at('9:05'));
t = turn(
  leo,
  at('9:05'),
  [
    { tool: 'WebSearch', activity: 'web', summary: 'specialty coffee autumn blend 250g price', secs: 20 },
    { tool: 'WebFetch', activity: 'web', summary: 'roastery-a.example/shop/autumn', secs: 30 },
    { tool: 'WebFetch', activity: 'web', summary: 'kaffeeklatsch.example/blends', secs: 30 },
    { tool: 'WebSearch', activity: 'web', summary: 'seasonal coffee subscription price 2026', secs: 25 },
    { tool: 'WebFetch', activity: 'web', summary: 'beanbox.example/autumn-2026', secs: 30 },
    { tool: 'Write', activity: 'edit', summary: 'research/autumn-prices.md', secs: 40, lines: [62, 0] },
    { tool: 'Read', activity: 'read', summary: 'research/autumn-prices.md', secs: 8 },
  ],
  undefined,
  [
    'Find roasters that sell an autumn blend',
    'Note their prices for 250 g and 1 kg',
    'Write up what to charge',
  ],
);
taskState(
  tPrice,
  {
    status: 'done',
    result:
      'Most roasters charge €14–17 for 250 g. Suggest €15.50, free shipping over €40, and a 1 kg bag for cafés.',
    files: ['research/autumn-prices.md'],
  },
  at('10:12'),
);

// Ava: writing, and a question for the owner.
taskState(tPost, { status: 'running' }, at('9:10'));
t = turn(
  ava,
  at('9:10'),
  [
    { tool: 'Read', activity: 'read', summary: 'vault/brand-voice.md', secs: 10 },
    { tool: 'Read', activity: 'read', summary: 'vault/launches/spring-2026.md', secs: 8 },
    { tool: 'Write', activity: 'edit', summary: 'posts/autumn-blend.md', secs: 70, lines: [48, 0] },
  ],
  {
    text: '❓ Should the launch email go to all 2,140 subscribers, or only people who ordered in the last 6 months?',
    ask: true,
  },
  ['Read how Northwind writes', 'Write the launch post', 'Ask who the email goes to'],
);
owner(ava, 'All subscribers — but skip anyone who turned off promo emails.', at('10:35'));
t = turn(
  ava,
  at('10:35', 20),
  [
    { tool: 'Write', activity: 'edit', summary: 'emails/autumn-blend.md', secs: 60, lines: [36, 0] },
    { tool: 'Edit', activity: 'edit', summary: 'posts/autumn-blend.md', secs: 25, lines: [6, 4] },
  ],
  { text: 'Done: the post and the email are ready, written for everyone who still wants promo emails.' },
);
taskState(
  tPost,
  {
    status: 'done',
    result:
      'Launch post and email ready (“Warm notes of fig and cocoa”). Email goes to subscribers who allow promos.',
    files: ['posts/autumn-blend.md', 'emails/autumn-blend.md'],
  },
  at('11:31'),
);

// Sam: the shop page, tests, and a push that needs the owner's OK.
taskState(tShop, { status: 'running' }, at('9:15'));
t = turn(
  sam,
  at('9:15'),
  [
    { tool: 'Read', activity: 'read', summary: 'shop/products.json', secs: 8 },
    { tool: 'Grep', activity: 'search', summary: 'spring-blend', secs: 6 },
    { tool: 'Edit', activity: 'edit', summary: 'shop/products.json', secs: 40, lines: [38, 2] },
    { tool: 'Write', activity: 'edit', summary: 'shop/pages/autumn-blend.html', secs: 60, lines: [84, 0] },
    { tool: 'Bash', activity: 'test', summary: 'npm test', secs: 50 },
    { tool: 'Bash', activity: 'git', summary: 'git commit -m "Autumn Blend"', secs: 4 },
  ],
  undefined,
  [
    'Look at how the shop lists a blend',
    'Add the Autumn Blend to the product list',
    'Build its page',
    'Run the shop’s tests',
    'Save the work',
  ],
);
t = approval(
  sam,
  {
    summary: 'git push origin main',
    plain: 'publish the new Autumn Blend page on your shop',
    why: 'git push sends code to a shared repository',
    said: 'The Autumn Blend page is ready and tested: 250 g and 1 kg bags, with photos and tasting notes.',
    signature: 'git push',
  },
  at('10:58'),
  at('11:16'),
);
t = turn(
  sam,
  t,
  [{ tool: 'WebFetch', activity: 'web', summary: 'northwind.example/shop/autumn-blend', secs: 12 }],
  {
    text: 'The Autumn Blend is live on the shop: €15.50 for 250 g, €52 for 1 kg, with photos and tasting notes.',
  },
);
taskState(
  tShop,
  { status: 'done', result: 'Autumn Blend is live on the shop (250 g and 1 kg), checked on the live site.' },
  at('11:24'),
);

// Noor: the inbox, replies drafted, sending needs an OK.
taskState(tMail, { status: 'running' }, at('9:20'));
t = turn(
  noor,
  at('9:20'),
  [
    { tool: 'mcp__gmail__search', activity: 'mcp', summary: 'inbox: unread this week', secs: 10 },
    { tool: 'mcp__gmail__read', activity: 'mcp', summary: '9 emails', secs: 30 },
    { tool: 'Read', activity: 'read', summary: 'vault/shipping-and-refunds.md', secs: 10 },
    { tool: 'Write', activity: 'edit', summary: 'drafts/replies-oct-6.md', secs: 90, lines: [70, 0] },
  ],
  undefined,
  ['Read this week’s unread emails', 'Check the shipping and refund rules', 'Draft a reply to each'],
);
t = approval(
  noor,
  {
    summary: 'send 6 email replies',
    plain: 'send replies to 6 customers',
    why: 'sending email reaches outside this Mac',
    said: 'Six replies are ready: shipping questions, one refund and a café that wants to order.',
  },
  at('11:50'),
  at('12:08'),
);
taskState(
  tMail,
  {
    status: 'done',
    result:
      'Answered 6 customers: 4 shipping questions, 1 refund (within policy), and a café that wants 10 kg a month — passed to Mia.',
  },
  at('12:15'),
);
add(
  {
    source: 'daemon',
    kind: 'message',
    agentId: 'ceo',
    text: 'Noor → Mia: a café wants 10 kg a month',
    data: {
      chat: {
        from: 'colleague',
        name: 'Noor',
        content: 'Café Lumen asked for 10 kg a month of the Autumn Blend. Can you take it from here?',
      },
    },
  },
  at('12:16'),
);

// Lunch check-in from the CEO.
t = turn('ceo', at('12:30'), [{ tool: 'Read', activity: 'read', summary: 'tasks: today', secs: 6 }], {
  text: '❓ Lunch update: prices are researched, the shop page is live, the post and email are ready, and every customer email is answered. Café Lumen wants 10 kg a month — shall I prepare a wholesale offer?',
  ask: true,
});
owner('ceo', 'Yes please — keep it simple, 30 days to pay.', at('13:02'));
t = turn(
  'ceo',
  at('13:02', 15),
  [{ tool: 'mcp__offivelle__assign_task', activity: 'delegate', summary: 'Leo: wholesale offer', secs: 4 }],
  {
    text: 'On it — Leo is drafting the offer for Café Lumen.',
  },
);
const tOffer = task(
  leo,
  'Draft a wholesale offer for Café Lumen (10 kg/month, 30 days to pay)',
  'ceo',
  at('13:04'),
);
taskState(tOffer, { status: 'running' }, at('13:06'));
t = turn(leo, at('13:06'), [
  { tool: 'Read', activity: 'read', summary: 'research/autumn-prices.md', secs: 8 },
  { tool: 'Read', activity: 'read', summary: 'vault/wholesale-terms.md', secs: 10 },
  { tool: 'Write', activity: 'edit', summary: 'offers/cafe-lumen.md', secs: 70, lines: [41, 0] },
]);
taskState(
  tOffer,
  {
    status: 'done',
    result: 'Offer for Café Lumen: 10 kg/month at €44/kg, delivered every other Monday, 30 days to pay.',
    files: ['offers/cafe-lumen.md'],
  },
  at('14:08'),
);

// Afternoon: social posts, and a bug the owner noticed.
const tSocial = task(ava, 'Make 3 short social posts for launch day', 'ceo', at('14:20'));
taskState(tSocial, { status: 'running' }, at('14:22'));
t = turn(ava, at('14:22'), [
  { tool: 'Read', activity: 'read', summary: 'posts/autumn-blend.md', secs: 8 },
  { tool: 'Write', activity: 'edit', summary: 'social/autumn-launch.md', secs: 60, lines: [24, 0] },
]);
taskState(
  tSocial,
  {
    status: 'done',
    result: 'Three posts ready for Friday morning, lunch and evening.',
    files: ['social/autumn-launch.md'],
  },
  at('15:18'),
);

const tBug = task(sam, 'The checkout shows the wrong shipping estimate for Austria', 'owner', at('15:30'));
taskState(tBug, { status: 'running' }, at('15:31'));
t = turn(sam, at('15:31'), [
  { tool: 'Grep', activity: 'search', summary: '"shippingEstimate" in shop/', secs: 6 },
  { tool: 'Read', activity: 'read', summary: 'shop/checkout/shipping.js', secs: 10 },
  { tool: 'Bash', activity: 'test', summary: 'npm test -- shipping', secs: 30, error: true },
  { tool: 'Edit', activity: 'edit', summary: 'shop/checkout/shipping.js', secs: 30, lines: [9, 3] },
  { tool: 'Bash', activity: 'test', summary: 'npm test -- shipping', secs: 30 },
  { tool: 'Bash', activity: 'git', summary: 'git commit -m "Fix Austria shipping estimate"', secs: 4 },
]);
t = approval(
  sam,
  {
    summary: 'git push origin main',
    plain: 'publish the shipping fix on your shop',
    why: 'git push sends code to a shared repository',
    said: 'Austria now shows the right delivery time, 3–5 days. A test checks it from now on.',
    signature: 'git push',
  },
  at('16:05'),
  at('16:12'),
);
taskState(
  tBug,
  { status: 'done', result: 'Austria now shows 3–5 days (it said 1–2). A test checks it from now on.' },
  at('16:20'),
);

// End of the day.
turn(
  'ceo',
  at('16:45'),
  [{ tool: 'Write', activity: 'memory', summary: 'vault/journal/2026-10-06.md', secs: 20, lines: [18, 0] }],
  {
    text: 'That’s the day: 7 tasks done, the launch is ready for Friday, and Café Lumen’s offer is waiting for your look. See you tomorrow!',
  },
);

// ── Write it ─────────────────────────────────────────────────────────────
// Each person's work was written in turn: put the day in time order, numbered after the setup.
const all = log.since(0, 100_000);
const events = [
  ...all.slice(0, setupUntil),
  ...all
    .slice(setupUntil)
    .sort((x, y) => x.ts - y.ts)
    .map((e, i) => ({ ...e, seq: setupUntil + i + 1 })),
];
const out = join(REPO_ROOT, 'apps/web/src/demo/day.json');
writeFileSync(out, `${JSON.stringify({ setupUntil, events })}\n`);
console.log(`· ${events.length} events (${setupUntil} setup) → ${out}`);
hub.close();
log.close();
rmSync(dir, { recursive: true, force: true });
