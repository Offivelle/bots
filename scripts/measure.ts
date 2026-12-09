/** Draw calls and triangles per camera (dev server): `pnpm tsx scripts/measure.ts [cam…]` */
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, WEB_PORT } from '../packages/runtime/src/index.ts';

const cams = process.argv.slice(2).length ? process.argv.slice(2) : ['overview', 'engineering', 'ceo'];
const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
// QUALITY=low|medium|high|ultra measures that graphics setting.
const quality = process.env.QUALITY;
if (quality) await page.addInitScript((q) => localStorage.setItem('mw-quality', q), quality);
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
// Let the sign-in finish (it sets the cookie) before moving on.
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
for (const cam of cams) {
  await page.goto(`${base}?cam=${cam}&fx=0`); // effects off: their final pass resets the counter
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
    timeout: 15_000,
  });
  await page.waitForTimeout(4000);
  const info = await page.evaluate(() => {
    // biome-ignore lint/suspicious/noExplicitAny: dev-only hook
    const r3f = (window as any).__r3f;
    const i = r3f?.gl?.info?.render;
    return i ? { calls: i.calls, triangles: i.triangles } : null;
  });
  console.log(cam, JSON.stringify(info));
}
await browser.close();
