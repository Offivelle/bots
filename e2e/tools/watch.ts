/**
 * Watches a real agent build a small web page, through its Screen, and saves pictures of it.
 *
 *   pnpm exec tsx e2e/tools/watch.ts <outDir> [Claude|ChatGPT]
 *
 * Uses the CLIs installed on this computer (a few turns of the owner's plan). The world lives in
 * a temporary folder.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { startWorld } from '../harness.ts';

const out = process.argv[2] ?? 'e2e/.results/watch';
const brain = process.argv[3] === 'ChatGPT' ? 'codex' : 'claude';
mkdirSync(out, { recursive: true });

const world = await startWorld({
  realClis: true,
  // To look at how the app starts the CLI: a wrapper that records it, then runs the real one.
  ...(process.env.OFFIVELLE_CLAUDE_BIN
    ? { env: { OFFIVELLE_CLAUDE_BIN: process.env.OFFIVELLE_CLAUDE_BIN } }
    : {}),
});
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems: string[] = [];
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console: ${m.text().slice(0, 200)}`);
});
page.on('pageerror', (e) => problems.push(`page error: ${String(e).slice(0, 200)}`));
try {
  await world.setUpCompany();
  const sam = await world.call<{ id: string }>('POST', '/v1/agents', {
    name: 'Sam',
    departmentId: 'engineering',
    positionId: 'software-engineer',
    provider: brain,
    toolTier: 'workspace',
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('mw-quality', 'low');
    } catch {
      // the agent's own page, in its closed frame, has no storage
    }
  });
  await page.goto(world.link);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await world.call('POST', `/v1/agents/${sam.id}/chat`, {
    content:
      process.argv[4] === 'big'
        ? 'Make a small website for our coffee shop in a folder called site, in one go: a home page (index.html) with a headline, a menu page (menu.html) with three coffees and prices, a contact page (contact.html) with a form, one shared style.css that makes all three look warm and friendly, and a short README.md that says what each file is. Link the three pages to each other.'
        : 'Make a small one-page website for our coffee shop in a folder called site: index.html with a headline, three of our coffees with prices, and a contact form, plus style.css to make it look warm and friendly. Keep it simple and finish in one go.',
  });
  await page.evaluate(
    (id) => window.__world?.store.setState({ selectedAgentId: id, dialog: 'screen' }),
    sam.id,
  );
  const started = Date.now();
  let shot = 0;
  for (;;) {
    await page.waitForTimeout(shot < 3 ? 6000 : 10_000);
    shot += 1;
    await page.screenshot({ path: `${out}/screen-${String(shot).padStart(2, '0')}.png` });
    const { busy } = await world.call<{ busy: boolean }>('GET', `/v1/agents/${sam.id}/story`);
    if (!busy || Date.now() - started > 4 * 60_000) break;
  }
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/screen-done.png` });
  const steps = await page.evaluate(() =>
    [...document.querySelectorAll('.step')].map((li) => (li as HTMLElement).innerText.replace(/\s+/g, ' ')),
  );
  console.log(`done after ${Math.round((Date.now() - started) / 1000)} s, ${shot} pictures`);
  console.log('steps on the Screen:\n  ' + steps.join('\n  '));
  {
    const all = (
      await world.call<{ events: Array<{ kind: string; tool?: { name: string } }> }>(
        'GET',
        `/v1/agents/${sam.id}/story`,
      )
    ).events;
    const count: Record<string, number> = {};
    for (const e of all) count[e.kind] = (count[e.kind] ?? 0) + 1;
    console.log('events by kind:', JSON.stringify(count));
  }
  console.log(
    'the plan:\n  ' +
      (
        await page.evaluate(() =>
          [...document.querySelectorAll('.plan-item')].map((li) =>
            (li as HTMLElement).innerText.replace(/\s+/g, ' '),
          ),
        )
      ).join('\n  '),
  );
  // "Explain simply": the agent's own words about the job.
  await page.getByRole('button', { name: 'Explain simply' }).click();
  const plain = page.getByRole('region', { name: 'In plain words' });
  await page.getByRole('button', { name: 'Explain again' }).waitFor({ timeout: 120_000 });
  console.log('in plain words:\n  ' + (await plain.innerText()).replace(/\n+/g, '\n  '));
  console.log(
    'why:\n  ' +
      (await page.evaluate(() => document.querySelectorAll('.step-why').length)) +
      ' steps have a "Why?"',
  );
  await page.screenshot({ path: `${out}/screen-plain.png` });
  // The real thing behind the steps: open every one and take a picture.
  await page.getByRole('button', { name: 'Show the real thing' }).click();
  for (const more of await page.locator('.step-more').all()) await more.click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/screen-real.png` });
  console.log(
    'details:\n  ' +
      (
        await page.evaluate(() =>
          [...document.querySelectorAll('.step-detail')].map((d) =>
            (d as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 160),
          ),
        )
      ).join('\n  '),
  );
  console.log(
    'files offered:',
    await page.evaluate(() =>
      [...document.querySelectorAll('.screen-files button')].map((b) => (b as HTMLElement).innerText),
    ),
  );
  console.log(
    'result pane:',
    await page.evaluate(
      () =>
        document.querySelector(
          '.screen-result iframe, .screen-result img, .screen-words, .screen-text, .screen-empty',
        )?.className,
    ),
  );
  if (process.argv[4] === 'big') {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const site = join(world.home, 'workspaces', sam.id, 'site');
    const there = () =>
      ['index.html', 'menu.html', 'contact.html', 'style.css'].filter((f) => existsSync(join(site, f)));
    // Undo, then bring the changes back, with the real files on disk as the proof.
    console.log('before undo, on disk:', there());
    const receipt = page.locator('.step', { hasText: 'Files changed' }).last();
    await receipt.getByRole('button', { name: 'Undo these changes' }).click();
    await receipt.getByRole('button', { name: 'Yes, undo' }).click();
    await page.getByText(/You undid that/).waitFor({ timeout: 20_000 });
    console.log('after undo, on disk:', there());
    const undo = page.locator('.step', { hasText: 'You undid that' });
    await undo.getByRole('button', { name: 'Bring the changes back' }).click();
    await undo.getByRole('button', { name: 'Yes, bring them back' }).click();
    await page.waitForTimeout(2500);
    console.log('after bringing back, on disk:', there());
    await page.screenshot({ path: `${out}/screen-undo.png` });

    // The Map: does a real agent ask it, and does the answer help? Asked of the CEO, who did not
    // make these files and can't open Sam's folder: the Map is the only way to know.
    const asked = 'ceo';
    const before = (await world.call<{ events: unknown[] }>('GET', `/v1/agents/${asked}/story`)).events
      .length;
    await world.call('POST', `/v1/agents/${asked}/chat`, {
      content:
        'Sam just built our website. Which files did Sam make, and which file gives the menu page its look? Answer in two short sentences.',
    });
    const t0 = Date.now();
    for (;;) {
      await page.waitForTimeout(4000);
      const { busy } = await world.call<{ busy: boolean }>('GET', `/v1/agents/${asked}/story`);
      if (!busy || Date.now() - t0 > 3 * 60_000) break;
    }
    const story = await world.call<{
      events: Array<{
        kind: string;
        tool?: { name: string; summary?: string };
        data?: { chat?: { from?: string; content?: string } };
      }>;
    }>('GET', `/v1/agents/${asked}/story`);
    const fresh = story.events.slice(before);
    console.log(
      'tools used for the Map question:',
      fresh
        .filter((e) => e.kind === 'tool.started')
        .map((e) => e.tool?.name.replace(/^mcp__(offivelle|myworld)__/, '')),
    );
    console.log(
      'answer:',
      fresh
        .filter((e) => e.kind === 'message' && e.data?.chat?.from === 'agent')
        .map((e) => e.data?.chat?.content)
        .join(' | '),
    );
    console.log(`(the Map question took ${Math.round((Date.now() - t0) / 1000)} s)`);
  }
} finally {
  console.log('problems:', JSON.stringify([...new Set(problems)]));
  await browser.close();
  await world.stop();
}
