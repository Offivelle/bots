/** Screenshots of the Apps & connectors panel: `pnpm tsx scripts/check-apps.ts <out-prefix>` (needs `pnpm dev`). */
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, WEB_PORT } from '../packages/runtime/src/index.ts';

const out = process.argv[2] ?? 'apps';
const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(
  () =>
    (
      window as unknown as { __world?: { store: { getState(): { connection: string } } } }
    ).__world?.store.getState().connection === 'live',
  null,
  { timeout: 20_000 },
);
await page.waitForTimeout(1500);
await page.click('button.apps-btn');
await page.waitForSelector('.connectors .app-card');
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}-1-list.png` });
await page.click('.app-card:has-text("Telegram")');
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}-2-telegram.png` });
await page.click('button.link');
await page.click('.app-card:has-text("Email (any provider)")');
await page.fill('input[type=email]', 'me@outlook.com');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}-3-email-outlook.png` });
await page.fill('input[type=email]', 'me@gmail.com');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}-4-email-gmail.png` });
await page.click('button:has-text("Back")');
await page.click('.app-card:has-text("MCP server (web address)")');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}-5-mcp.png` });
await page.click('button:has-text("Back")');
await page.fill('.apps-search', 'pay');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}-6-search.png` });
await page.keyboard.press('Escape');
await page.click('button[title^="Automations"]');
await page.waitForSelector('.automations');
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}-7-automations.png` });
await page.keyboard.press('Escape');
await page.evaluate(() =>
  (window as unknown as { __world?: { store: { setState(s: object): void } } }).__world?.store.setState({
    dialog: 'approvals',
  }),
);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}-8-approvals.png`, fullPage: true });
console.log('errors:', JSON.stringify(errors.slice(0, 10)));
await browser.close();
