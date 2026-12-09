/**
 * A picture of the 3D office with an agent's desk monitor showing the page it made (stand-in
 * agents, no plan used).
 *
 *   pnpm exec tsx e2e/tools/shot-desk.ts <outDir>
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { startWorld } from '../harness.ts';

const out = process.argv[2] ?? 'e2e/.results/desk';
mkdirSync(out, { recursive: true });
const world = await startWorld();
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems: string[] = [];
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(m.text().slice(0, 200));
});
page.on('pageerror', (e) => problems.push(String(e).slice(0, 200)));
try {
  await world.setUpCompany();
  const sam = await world.call<{ id: string; deskSlotId: string }>('POST', '/v1/agents', {
    name: 'Sam',
    departmentId: 'engineering',
    positionId: 'software-engineer',
    toolTier: 'workspace',
  });
  await world.call('POST', `/v1/agents/${sam.id}/chat`, { content: 'make-page for the shop' });
  await page.goto(world.link);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await page.waitForFunction(() => window.__office, null, { timeout: 30_000 });
  // Close the panels that would cover the room, and look at Engineering.
  await page.evaluate(() =>
    window.__world?.store.setState((s: { cameraNonce: number }) => ({
      focusRoomId: 'engineering',
      camera: 'free',
      autopilot: false,
      cameraNonce: s.cameraNonce + 1,
    })),
  );
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${out}/desk-room.png` });
  console.log('desk of Sam:', sam.deskSlotId, '· saved in', out);
} finally {
  console.log('problems:', JSON.stringify([...new Set(problems)]));
  await browser.close();
  await world.stop();
}
