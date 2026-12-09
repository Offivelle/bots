/**
 * Pictures of the Chat view at three window sizes, with the stand-in agents (no plan is used).
 *
 *   pnpm exec tsx e2e/tools/shot-chat.ts <outDir>
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { startWorld } from '../harness.ts';

const out = process.argv[2] ?? 'e2e/.results/chat';
mkdirSync(out, { recursive: true });
const world = await startWorld();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
try {
  await world.setUpCompany();
  await world.call('PATCH', '/v1/agents/ceo', { toolTier: 'workspace' });
  for (const [name, departmentId, positionId] of [
    ['Sam', 'engineering', 'software-engineer'],
    ['Mia', 'marketing', 'content-writer'],
  ])
    await world.call('POST', '/v1/agents', { name, departmentId, positionId }).catch(() => undefined);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('mw-settings', JSON.stringify({ view: 'chat' }));
    } catch {
      // a frame without storage
    }
  });
  await page.goto(world.link);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await world.call('POST', '/v1/agents/ceo/chat', { content: 'make-page for the shop' });
  await page.getByText('Files changed: 3 new').waitFor();
  await page.waitForTimeout(800);
  for (const [w, h] of [
    [1440, 900],
    [1000, 720],
    [390, 800],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/chat-${w}.png` });
  }
  console.log('saved in', out);
} finally {
  await browser.close();
  await world.stop();
}
