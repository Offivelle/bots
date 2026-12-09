import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './harness.ts';

/**
 * The docs' pictures (docs/site/img), taken from a test world with stand-in AI programs, so they
 * show the app as it really is and nothing of anyone's own data:
 *
 *   DOCS_SHOTS=1 npx playwright test e2e/docs-shots.spec.ts
 *
 * Skipped in the normal test run. Windows of the operating system (installers, the menu bar) are
 * not taken here.
 */
const OUT = join(import.meta.dirname, '..', 'docs', 'site', 'img');
test.skip(!process.env.DOCS_SHOTS, 'only with DOCS_SHOTS=1');
// As the desktop app runs it (OFFIVELLE_RESOURCES set): no "Builder", which only a source run has.
test.use({
  viewport: { width: 1440, height: 900 },
  worldOptions: { env: { OFFIVELLE_RESOURCES: join(import.meta.dirname, '..') } },
});
test.describe.configure({ mode: 'serial' });

const dialog = (app: Page) => app.getByRole('dialog').first();
/** A picture as WebP (a tenth of a PNG's size), encoded by the page's own browser. */
async function webp(app: Page, png: Buffer): Promise<Buffer> {
  const b64 = await app.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return canvas.toDataURL('image/webp', 0.88).split(',')[1] ?? '';
  }, png.toString('base64'));
  return Buffer.from(b64, 'base64');
}

/** A picture of the open window (dialog) alone, after it settled: <name>.webp. */
async function shoot(app: Page, name: string, whole = false): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  await app.waitForTimeout(600);
  const png = whole ? await app.screenshot() : await dialog(app).screenshot();
  const file = join(OUT, name.replace(/\.png$/, '.webp'));
  rmSync(join(OUT, name), { force: true });
  writeFileSync(file, await webp(app, png));
}

async function openPanel(app: Page, name: string): Promise<void> {
  await app.evaluate((d) => window.__world?.store.setState({ dialog: d, selectedAgentId: null }), name);
  await expect(dialog(app)).toBeVisible();
  await app.waitForTimeout(1200);
}

test('the first-run setup, step by step', async ({ app }) => {
  const step = (name: string | RegExp) => app.getByRole('dialog', { name });
  const next = () => app.getByRole('dialog').getByRole('button', { name: 'Continue' });

  await expect(step(/Welcome to Offivelle Bots/)).toBeVisible();
  await expect(app.getByRole('list', { name: 'Free local AI apps on this computer' })).toBeVisible({
    timeout: 60_000,
  });
  await shoot(app, 'first-run-your-computer.png');
  await next().click({ timeout: 60_000 });

  await expect(step('Choose your AI')).toBeVisible();
  await shoot(app, 'first-run-your-ai.png');
  await app.locator('.brain-card:has(strong:text-is("Claude"))').click();

  await expect(step('Connect Claude')).toBeVisible();
  await expect(app.getByText(/Signed in to Claude/)).toBeVisible();
  await shoot(app, 'first-run-connect.png');
  await next().click();

  await expect(step('Your apps')).toBeVisible();
  await shoot(app, 'first-run-apps.png');
  await next().click();
  await expect(step("Your team's hands")).toBeVisible();
  await shoot(app, 'first-run-hands.png');
  await next().click();

  await expect(step('About you')).toBeVisible();
  await app.getByLabel('Your first name').fill('Dana');
  await app.getByLabel('What does your business do?').fill('We roast and sell coffee beans online.');
  await shoot(app, 'first-run-about-you.png');
  await next().click();

  await expect(step('Your CEO')).toBeVisible();
  await app.getByLabel('Name your CEO').fill('Mia');
  await shoot(app, 'first-run-your-ceo.png');
  await next().click();

  await expect(step('A first job')).toBeVisible();
  await shoot(app, 'first-run-first-job.png');
});

test.describe('the app, set up', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('the office and every main panel', async ({ app, page }) => {
    await page.reload();
    await expect(app.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
    await app.waitForTimeout(6000);
    await shoot(app, 'office-overview.png', true);

    const panels: Array<[string, string]> = [
      ['hire', 'hire-dialog.png'],
      ['brains', 'brains-panel.png'],
      ['company', 'company-and-ceo.png'],
      ['apps', 'apps-panel.png'],
      ['library', 'library-panel.png'],
      ['hands', 'hands-panel.png'],
      ['automations', 'automations-panel.png'],
      ['tasks', 'tasks-dialog.png'],
      ['approvals', 'approvals-panel.png'],
      ['vault', 'company-memory.png'],
      ['phone', 'phone-panel.png'],
      ['import', 'import-panel.png'],
      ['settings', 'settings.png'],
      ['report', 'report-dialog.png'],
    ];
    for (const [name, file] of panels) {
      await openPanel(app, name);
      await shoot(app, file);
      await app.keyboard.press('Escape');
      await expect(app.getByRole('dialog')).toHaveCount(0);
    }
  });

  test("a bot's Screen and the Chat view", async ({ app, world, problems }) => {
    problems.allow(/sandboxed|Blocked a frame|SecurityError/);
    await world.call('PATCH', '/v1/agents/ceo', { toolTier: 'workspace' });
    await app.getByRole('button', { name: /^Talk to / }).click();
    const box = app.getByRole('textbox', { name: /^Message / });
    await box.fill('make-page for the shop');
    await box.press('Enter');
    await app.getByRole('button', { name: /^Watch .+ work$/ }).click();
    const screen = app.getByRole('dialog', { name: /’s screen$/ });
    await expect(screen.getByText('Writing style.css')).toBeVisible({ timeout: 30_000 });
    await app.waitForTimeout(2500);
    await shoot(app, 'bot-screen.png');
    await app.keyboard.press('Escape');

    await app.getByRole('button', { name: 'Chat view', exact: true }).click();
    await expect(app.locator('.chat-view')).toBeVisible();
    await app.waitForTimeout(2500);
    await shoot(app, 'office-chat-view.png', true);
  });
});
