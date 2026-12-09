/**
 * The first run, end to end, timed: choose a brain → connect → apps → hands → about you → a first job →
 * the celebration with the finished work. Run against a fresh world (it needs one that hasn't
 * been set up yet):
 *
 *   OFFIVELLE_HOME=/tmp/fresh OFFIVELLE_DAEMON_PORT=7520 OFFIVELLE_WEB_PORT=7521 pnpm start   # one terminal
 *   OFFIVELLE_HOME=/tmp/fresh OFFIVELLE_WEB_PORT=7521 pnpm check:onboarding chatgpt [outDir]
 *
 * The brain (chatgpt | claude | local) must already be installed and signed in on this computer —
 * this checks the screens and the time to the first result, not the installers. It runs one real
 * quick job on that brain.
 */
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, REPO_ROOT, WEB_PORT } from '../packages/runtime/src/index.ts';

const [brainArg = 'chatgpt', outArg] = process.argv.slice(2);
const names = { chatgpt: 'ChatGPT', claude: 'Claude', local: 'Free, on this computer' } as const;
if (!(brainArg in names)) throw new Error('brain: chatgpt | claude | local');
const brain = brainArg as keyof typeof names;
const outDir = outArg && isAbsolute(outArg) ? outArg : join(REPO_ROOT, outArg ?? 'docs/shots/onboarding');
mkdirSync(outDir, { recursive: true });

const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
const shot = async (name: string) => {
  await page.screenshot({ path: join(outDir, `${name}.png`) });
  console.log(`  📸 ${name}.png`);
};

const started = Date.now();
const t = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;

await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.getByRole('dialog', { name: 'Welcome to Offivelle Bots' }).waitFor({ timeout: 20_000 });
console.log(`${t()} first-run screen`);
await shot('1-brain');

await page.locator('.brain-card', { hasText: names[brain] }).click();
const next = page.getByRole('button', { name: 'Continue' });
await next.waitFor();
await page.waitForFunction(
  () => !(document.querySelector('.modal footer .btn.primary') as HTMLButtonElement | null)?.disabled,
  null,
  { timeout: 120_000 },
);
console.log(`${t()} ${names[brain]} connected`);
await shot('2-connect');
await next.click();

// Apps and hands: both can be skipped on the first run.
await page.getByRole('dialog', { name: 'Your apps' }).waitFor();
await shot('2b-apps');
await page.getByRole('button', { name: 'Continue' }).click();
await page.getByRole('dialog', { name: "Your team's hands" }).waitFor();
await page.locator('.hand').first().waitFor({ timeout: 20_000 });
await shot('2c-hands');
await page.getByRole('button', { name: 'Continue' }).click();

await page.getByRole('dialog', { name: 'About you' }).waitFor();
await page.getByLabel('Your first name').fill('Ana');
await page
  .getByLabel('What does your business do?')
  .fill('We roast specialty coffee in Lisbon and sell it to cafés.');
await page.getByLabel(/Who are your customers/).fill('Independent cafés in Portugal');
await page.getByLabel(/goal for the next 30 days/).fill('Sign 10 new cafés');
await page.getByLabel(/Name your CEO/).fill('Nora');
await shot('3-about');
await page.getByRole('button', { name: 'Continue' }).click();

await page.getByRole('dialog', { name: 'A first job' }).waitFor();
await shot('4-job');
console.log(`${t()} picking a first job`);
await page.locator('.job-card', { hasText: 'Write my homepage text' }).click();

await page.locator('.first-job').waitFor({ timeout: 20_000 });
await page.waitForTimeout(1500);
await shot('5-working');
await page.getByRole('dialog', { name: /first work is done/ }).waitFor({ timeout: 5 * 60_000 });
console.log(`${t()} ✅ first finished work`);
await page.waitForTimeout(800);
await shot('6-done');

if (errors.length > 0) console.log(`page errors:\n  ${errors.join('\n  ')}`);
console.log(`total ${t()} — target: under 3:00 (180s)`);
await browser.close();
