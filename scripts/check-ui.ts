/**
 * Headless UI check: signs in, opens the replay and scrubs it, and opens an agent's settings —
 * saving screenshots. `pnpm tsx scripts/check-ui.ts <outDir>`
 */
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, REPO_ROOT, WEB_PORT } from '../packages/runtime/src/index.ts';

const outArg = process.argv[2] ?? 'docs/shots/check';
const out = isAbsolute(outArg) ? outArg : join(REPO_ROOT, outArg);
mkdirSync(out, { recursive: true });
const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
const errors: string[] = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});

// On any failure: a screenshot and what the page thought, then exit non-zero.
process.on('unhandledRejection', async (err) => {
  console.error(`FAILED: ${(err as Error).message.split('\n')[0]}`);
  const st = await page
    .evaluate(() => {
      const s = window.__world?.store.getState();
      return {
        dialog: s?.dialog,
        replay: !!s?.replay,
        onboarded: s?.world.company.onboarded,
        seq: s?.world.seq,
      };
    })
    .catch(() => null);
  console.error('state', JSON.stringify(st));
  await page.screenshot({ path: join(out, 'failure.png') }).catch(() => undefined);
  await browser.close();
  process.exit(1);
});

// 1. Replay: open, scrub to the middle, screenshot, back to live.
await page.goto(`${base}?cam=overview`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
await page.getByRole('button', { name: /Replay/ }).click();
await page.waitForFunction(() => window.__world?.store.getState().replay?.loading === false, null, {
  timeout: 30_000,
});
const r = await page.evaluate(() => window.__world?.store.getState().replay);
const slider = page.getByRole('slider', { name: 'When' });
await slider.evaluate(
  (el, v) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  },
  Math.round(((r?.first ?? 0) + (r?.last ?? 0)) / 2),
);
await page.waitForTimeout(2500);
await page.screenshot({ path: join(out, 'replay.png') });
const mid = await page.evaluate(() => {
  const s = window.__world?.store.getState();
  return { seq: s?.world.seq, agents: Object.keys(s?.world.agents ?? {}).length, replay: s?.replay?.seq };
});
await page.getByRole('button', { name: 'Back to live' }).click();
const live = await page.evaluate(() => window.__world?.store.getState().world.seq);
console.log('replay', JSON.stringify({ range: [r?.first, r?.last], mid, liveAfter: live }));

// 2. The CEO's settings with the look picker.
await page.goto(`${base}?cam=ceo`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
await page.getByRole('button', { name: /Talk to/ }).click();
await page.waitForTimeout(800);
await page.locator('.composer .model-pill').click();
await page.waitForTimeout(1500);
await page.screenshot({ path: join(out, 'settings.png') });
console.log(`saved ${out}`);
if (errors.length) console.log(`console errors:\n  ${errors.slice(0, 10).join('\n  ')}`);
await browser.close();
