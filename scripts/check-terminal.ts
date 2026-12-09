/** Headless check of the owner terminal: open it, start a shell, type, screenshot. */
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, WEB_PORT } from '../packages/runtime/src/index.ts';

const out = process.argv[2] ?? 'terminal.png';
const base = `http://localhost:${WEB_PORT}/`;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
await page.goto(`${base}?cam=overview`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});
await page.getByRole('button', { name: /Owner/ }).click();
await page.getByRole('button', { name: /^Terminal/ }).click();
await page.waitForTimeout(1500);
await page.locator('.xterm-host').click();
await page.keyboard.type('echo "Offivelle Bots owner terminal" && git log --oneline -3\n');
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
const text = await page.locator('.xterm-rows').innerText();
console.log(
  text
    .split('\n')
    .filter((l) => l.trim())
    .slice(-6)
    .join('\n'),
);
// Clean up the session.
await page.evaluate(async () => {
  const r = await fetch('/v1/terminals', { credentials: 'same-origin' });
  const { terminals } = (await r.json()) as { terminals: Array<{ id: string }> };
  for (const t of terminals)
    await fetch(`/v1/terminals/${t.id}`, { method: 'DELETE', credentials: 'same-origin' });
});
await browser.close();
