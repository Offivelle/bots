/**
 * Screenshots of the Liquid Glass look in every theme: `pnpm check:look [outDir] [only…]`.
 * Each shot sets Settings → Appearance (stored in the page's localStorage), opens a panel and
 * saves a PNG. Uses the installed Google Chrome with the GPU (backdrop blur and refraction need it).
 *   only: shot names to take, e.g. `golden-dark settings-appearance`
 */
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { loadOrCreateTokens, REPO_ROOT, WEB_PORT } from '../packages/runtime/src/index.ts';

const [outArg, ...only] = process.argv.slice(2);
const outDir = outArg && isAbsolute(outArg) ? outArg : join(REPO_ROOT, outArg ?? 'docs/shots/look');
const base = `http://localhost:${WEB_PORT}/`;

type Look = Record<string, unknown>;
interface Shot {
  name: string;
  look: Look;
  /** Opens something before the screenshot. */
  open?: (page: Page) => Promise<void>;
  cam?: string;
}

const talkToCeo = async (page: Page) => {
  await page.getByRole('button', { name: /Talk to/ }).click();
};
const settings = (section: string) => async (page: Page) => {
  await page.evaluate((s) => {
    // biome-ignore lint/suspicious/noExplicitAny: test handle
    (window as any).__world.store.setState({ dialog: 'settings' });
    sessionStorage.setItem('mw-settings-section', s);
  }, section);
  await page.getByRole('dialog', { name: 'Settings' }).waitFor();
  await page
    .getByRole('button', { name: new RegExp(`^${section}`, 'i') })
    .first()
    .click();
};

/** The CEO's card on their settings (the pencil next to Close). */
const editCeo = async (page: Page) => {
  await talkToCeo(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
};

/** The model pill under the message box: brain, model and effort only. */
const modelPill = async (page: Page) => {
  await talkToCeo(page);
  await page.locator('.model-pill').click();
};

const onboarding = async (page: Page) => {
  await page.evaluate(() => {
    // biome-ignore lint/suspicious/noExplicitAny: test handle
    (window as any).__world.store.setState({ dialog: 'onboarding' });
  });
  await page.getByRole('dialog').first().waitFor();
};

const dialog = (name: string) => async (page: Page) => {
  await page.evaluate((d) => {
    // biome-ignore lint/suspicious/noExplicitAny: test handle
    (window as any).__world.store.setState({ dialog: d });
  }, name);
  await page.getByRole('dialog').first().waitFor();
};

const SHOTS: Shot[] = [
  { name: 'golden-dark', look: { theme: 'golden', mode: 'dark' }, open: talkToCeo, cam: 'ceo' },
  { name: 'golden-light', look: { theme: 'golden', mode: 'light' }, open: talkToCeo, cam: 'ceo' },
  { name: 'ocean-dark', look: { theme: 'ocean', mode: 'dark' }, open: talkToCeo, cam: 'ceo' },
  { name: 'agent-edit', look: { theme: 'golden', mode: 'dark' }, open: editCeo, cam: 'ceo' },
  { name: 'agent-edit-light', look: { theme: 'mac', mode: 'light' }, open: editCeo, cam: 'ceo' },
  { name: 'model-pill', look: { theme: 'golden', mode: 'dark' }, open: modelPill, cam: 'ceo' },
  { name: 'mac-light', look: { theme: 'mac', mode: 'light', accent: 'purple' }, cam: 'overview' },
  {
    name: 'golden-clear',
    look: { theme: 'golden', mode: 'dark', glass: 'clear', transparency: 0.7 },
    cam: 'overview',
  },
  { name: 'settings-appearance', look: { theme: 'golden', mode: 'dark' }, open: settings('Appearance') },
  { name: 'settings-world', look: { theme: 'golden', mode: 'dark' }, open: settings('World') },
  { name: 'settings-light', look: { theme: 'mac', mode: 'light' }, open: settings('Appearance') },
  { name: 'settings-privacy', look: { theme: 'golden', mode: 'dark' }, open: settings('Privacy') },
  { name: 'onboarding', look: { theme: 'golden', mode: 'dark' }, open: onboarding, cam: 'ceo' },
  { name: 'apps', look: { theme: 'golden', mode: 'dark' }, open: dialog('apps') },
  { name: 'share', look: { theme: 'golden', mode: 'dark' }, open: dialog('share') },
  { name: 'apps-light', look: { theme: 'mac', mode: 'light' }, open: dialog('apps') },
  {
    name: 'props-upload',
    look: { theme: 'golden', mode: 'dark' },
    open: async (page) => {
      await dialog('props')(page);
      await page.getByText('Add your own 3D model').click();
    },
  },
  {
    name: 'hire-own-character',
    look: { theme: 'mac', mode: 'light' },
    open: async (page) => {
      await dialog('hire')(page);
      await page.getByRole('button', { name: 'Add your own…' }).click();
    },
  },
];

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});

for (const shot of SHOTS) {
  if (only.length > 0 && !only.includes(shot.name)) continue;
  await page.evaluate((look) => {
    localStorage.setItem('mw-settings', JSON.stringify(look));
    localStorage.setItem('mw-quality', 'high');
  }, shot.look);
  await page.goto(`${base}?cam=${shot.cam ?? 'overview'}`);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
    timeout: 15_000,
  });
  await page.waitForTimeout(2500);
  if (shot.open) await shot.open(page);
  await page.waitForTimeout(900);
  const file = join(outDir, `${shot.name}.png`);
  await page.screenshot({ path: file });
  console.log(`saved ${file}`);
}

await browser.close();
if (errors.length > 0) {
  console.error(`page errors:\n${errors.join('\n')}`);
  process.exitCode = 1;
}
