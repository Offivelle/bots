/**
 * Screenshots of the app in other languages (for review by native speakers):
 * `pnpm check:languages [outDir] [de,ar,ja,…]` — the CEO's card and Settings in each, on the running
 * world. Without a folder they go to the system's temp folder (printed at the end).
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, WEB_PORT } from '../packages/runtime/src/index.ts';

const out = resolve(process.argv[2] || join(tmpdir(), 'offivelle-languages'));
mkdirSync(out, { recursive: true });
const langs = (process.argv[3] ?? 'de,ar,ja,ru,hi').split(',');
const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--use-angle=metal'],
});
const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 } });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
for (const lang of langs) {
  await page.evaluate((lang) => {
    localStorage.setItem('mw-language', lang);
    localStorage.setItem('mw-settings', JSON.stringify({ theme: 'golden', mode: 'dark' }));
  }, lang);
  await page.goto(`${base}?cam=ceo`);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await page.waitForSelector('.loader', { state: 'detached', timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.locator('.topbar .btn.talk').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/lang-${lang}-card.png` });
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    sessionStorage.setItem('mw-settings-section', 'appearance');
    window.__world?.store.setState({ dialog: 'settings' });
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/lang-${lang}-settings.png` });
  const dir = await page.evaluate(() => `${document.documentElement.lang}/${document.documentElement.dir}`);
  console.log(lang, '→', dir);
}
await page.evaluate(() => localStorage.setItem('mw-language', 'auto'));
await browser.close();
console.log(errors.length ? `errors: ${errors.join(' | ')}` : 'no page errors');
console.log(`screenshots → ${out}`);
