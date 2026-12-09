/**
 * Walks a new world from the welcome screen to a finished first job and saves pictures of the way,
 * for looking at with your own eyes (the specs check behaviour; this shows how it looks).
 *
 *   pnpm exec tsx e2e/tools/first-job.ts <outDir> [Claude|ChatGPT] [real]
 *
 * `real` uses the CLIs installed and signed in on this computer (a little of the owner's plan);
 * without it the stand-ins answer. The world itself always lives in a temporary folder.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { startWorld } from '../harness.ts';

const out = process.argv[2] ?? 'e2e/.results/first-job';
const brain = (process.argv[3] ?? 'Claude') as 'Claude' | 'ChatGPT';
const real = process.argv[4] === 'real';
mkdirSync(out, { recursive: true });

const world = await startWorld({ realClis: real });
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
page.on('response', (r) => {
  if (r.status() >= 400) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
});
const shot = (name: string) => page.screenshot({ path: `${out}/${brain}-${name}.png` });
const next = () => page.getByRole('dialog').getByRole('button', { name: 'Continue' });
interface TaskLine {
  status: string;
  title: string;
  result?: string;
}
const tasks = async (): Promise<TaskLine[]> =>
  Object.values(
    (await world.call<{ state: { tasks: Record<string, TaskLine> } }>('GET', '/v1/state')).state.tasks,
  );

try {
  await page.goto(world.link);
  await next().click({ timeout: 60_000 });
  await page.locator('.brain-card', { hasText: brain }).click();
  await page.waitForTimeout(real ? 6000 : 500);
  await shot('1-connect');
  await next().click({ timeout: 60_000 });
  await next().click();
  await next().click();
  await page.getByLabel('Your first name').fill('Dana');
  await page.getByLabel('What does your business do?').fill('We roast and sell coffee beans online.');
  await next().click();
  await shot('2-first-job');
  await page.getByRole('button', { name: /Plan my week/ }).click();
  const started = Date.now();
  await page.waitForTimeout(real ? 10_000 : 1500);
  await shot('3-working');
  for (let i = 0; i < (real ? 80 : 5); i++) {
    if ((await tasks()).some((t) => t.status === 'done' || t.status === 'failed')) break;
    await page.waitForTimeout(3000);
  }
  console.log(`first job settled after ${Math.round((Date.now() - started) / 1000)} s`);
  await page.waitForTimeout(2500);
  await shot('4-done');
  for (const t of await tasks()) console.log(`${t.status}: ${t.title}\n${(t.result ?? '').slice(0, 600)}\n`);
} finally {
  console.log('problems:', JSON.stringify([...new Set(problems)], null, 1));
  console.log(
    'daemon log:\n',
    world
      .log()
      .split('\n')
      .filter((l) => !l.includes('token='))
      .slice(-15)
      .join('\n')
      .slice(0, 1500),
  );
  await browser.close();
  await world.stop();
}
