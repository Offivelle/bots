import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, expectCleanText, test } from './harness.ts';

/** Every panel the top bar and settings can open. */
const DIALOGS = [
  'hire',
  'department',
  'brains',
  'company',
  'brief',
  'phone',
  'approvals',
  'tasks',
  'vault',
  'props',
  'system1',
  'apps',
  'automations',
  'hands',
  'library',
  'share',
  'import',
  'settings',
  'collections',
  'report',
] as const;

const SIZES = [
  { name: 'small', width: 900, height: 600 },
  { name: 'laptop', width: 1440, height: 900 },
] as const;

/** Pictures for looking through by eye: E2E_SHOTS=<folder> keeps one per panel, size and language. */
const SHOTS = process.env.E2E_SHOTS;

async function openPanel(app: Page, dialog: string): Promise<void> {
  await app.evaluate((d) => window.__world?.store.setState({ dialog: d, selectedAgentId: null }), dialog);
  await expect(app.getByRole('dialog')).toBeVisible();
  // Let the panel fetch what it shows.
  await app.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await app.waitForTimeout(300);
}

/** The panel fits the window: nothing of it lies outside, so nothing is unreachable. */
async function expectInsideWindow(app: Page, what: string): Promise<void> {
  const box = await app.getByRole('dialog').boundingBox();
  const view = app.viewportSize();
  expect(box, `${what}: no panel on screen`).not.toBeNull();
  if (!box || !view) return;
  expect(box.x, `${what}: starts left of the window`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${what}: starts above the window`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${what}: wider than the window`).toBeLessThanOrEqual(view.width + 1);
  expect(box.y + box.height, `${what}: taller than the window`).toBeLessThanOrEqual(view.height + 1);
}

for (const language of ['en', 'de', 'ar'] as const) {
  test.describe(`every panel opens (${language})`, () => {
    test.use({ storageState: undefined });

    for (const size of SIZES) {
      test(`${size.name} window`, async ({ page, world, problems }) => {
        test.setTimeout(180_000);
        void problems;
        await world.setUpCompany();
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.addInitScript((code) => localStorage.setItem('mw-language', code), language);
        await page.goto(world.link);
        await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
        if (language === 'ar') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

        for (const dialog of DIALOGS) {
          await test.step(dialog, async () => {
            await openPanel(page, dialog);
            await expectInsideWindow(page, `${dialog} (${language}, ${size.name})`);
            await expectCleanText(page);
            if (SHOTS) {
              mkdirSync(SHOTS, { recursive: true });
              await page.screenshot({ path: `${SHOTS}/${language}-${size.name}-${dialog}.png` });
            }
          });
        }

        // Settings: every section.
        await openPanel(page, 'settings');
        const tabs = page.getByRole('dialog').locator('button.set-nav');
        const count = await tabs.count();
        expect(count, 'settings sections').toBeGreaterThanOrEqual(7);
        for (let i = 0; i < count; i++) {
          await tabs.nth(i).click();
          await page.waitForTimeout(250);
          await expectInsideWindow(page, `settings section ${i} (${language}, ${size.name})`);
          await expectCleanText(page);
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/${language}-${size.name}-settings-${i}.png` });
        }
        expect(await page.evaluate(() => window.__world?.errors().length)).toBe(0);
      });
    }
  });
}
