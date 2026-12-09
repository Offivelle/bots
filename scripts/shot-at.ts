/** One screenshot from any camera position: `pnpm tsx scripts/shot-at.ts out.png px py pz tx ty tz [room]` */
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, WEB_PORT } from '../packages/runtime/src/index.ts';

const [out = 'shot.png', ...rest] = process.argv.slice(2);
const n = rest.slice(0, 6).map(Number);
const room = rest[6] ?? 'overview';
const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
await page.goto(`${base}?cam=${room}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
await page.waitForTimeout(6000);
await page.evaluate((v) => {
  // biome-ignore lint/suspicious/noExplicitAny: dev-only hook
  const r3f = (window as any).__r3f;
  const controls = (r3f?.get ? r3f.get() : r3f)?.controls;
  controls?.setLookAt(v[0], v[1], v[2], v[3], v[4], v[5], false);
}, n);
await page.waitForTimeout(2500);
await page.screenshot({ path: out });
console.log(`saved ${out}`);
await browser.close();
