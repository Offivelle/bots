/**
 * Pictures of the Map (the groups, then inside one with a file picked), with the stand-in agents.
 *
 *   pnpm exec tsx e2e/tools/shot-map.ts <outDir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { startWorld } from '../harness.ts';

const out = process.argv[2] ?? 'e2e/.results/map';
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
  // A few notes in the company memory, linked to each other.
  const vault = world.vault;
  if (vault) {
    mkdirSync(join(vault, 'Memory'), { recursive: true });
    writeFileSync(
      join(vault, 'Memory', 'Brand voice.md'),
      'Warm and plain. See [[Prices]] and [[Customers]].',
    );
    writeFileSync(join(vault, 'Memory', 'Prices.md'), 'House Blend 12. [[Brand voice]]');
    writeFileSync(join(vault, 'Memory', 'Customers.md'), 'Cafés and home brewers. [[Prices]]');
  }
  await world.call('POST', '/v1/agents/ceo/chat', { content: 'make-page for the shop' });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('mw-settings', JSON.stringify({ view: 'chat' }));
    } catch {
      // a frame without storage
    }
  });
  await page.goto(world.link);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await page.getByText('Files changed: 3 new').waitFor();
  await page.getByRole('button', { name: 'The Map' }).click();
  const map = page.getByRole('dialog', { name: 'The Map' });
  await map.getByRole('button', { name: /^CEO’s files, / }).waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/map-groups.png` });
  await map.getByRole('button', { name: /^CEO’s files, / }).click();
  await map.getByRole('button', { name: 'index.html, File' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/map-inside.png` });
  console.log('saved in', out);
} finally {
  await browser.close();
  await world.stop();
}
