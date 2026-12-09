/**
 * Deterministic screenshots of the world for review: `pnpm shots [outDir] [cam...]`.
 * Uses the installed Google Chrome (no browser download) and the admin sign-in link.
 */
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chromium } from '@playwright/test';
import { loadOrCreateTokens, REPO_ROOT, WEB_PORT } from '../packages/runtime/src/index.ts';

const [outArg, ...camArgs] = process.argv.slice(2);
const outDir = outArg && isAbsolute(outArg) ? outArg : join(REPO_ROOT, outArg ?? 'docs/shots/latest');
const cams = camArgs.length > 0 ? camArgs : ['overview', 'engineering', 'lobby', 'ceo'];
const base = `http://localhost:${WEB_PORT}/`;
/** Extra query for every shot, e.g. SHOT_QUERY="&fx=0" to disable post-processing. */
const extra = process.env.SHOT_QUERY ?? '';

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors: string[] = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));

// Sign in once; the HttpOnly cookie carries over to every shot.
await page.goto(`${base}?token=${loadOrCreateTokens().admin}`);
await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
  timeout: 15_000,
});

for (const cam of cams) {
  await page.goto(`${base}?cam=${cam}${extra}`);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
    timeout: 15_000,
  });
  await page.waitForTimeout(2500);
  const file = join(outDir, `${cam}.png`);
  await page.screenshot({ path: file });
  console.log(`saved ${file}`);
}

const summary = await page.evaluate(() => {
  const s = window.__world?.store.getState();
  if (!s) return null;
  return {
    seq: s.world.seq,
    agents: Object.values(s.world.agents).map((a) => `${a.name}:${a.status}:${a.activity}`),
    targets: [...(window.__world?.targets.entries() ?? [])].map(([id, t]) => `${id}→${t.key}`),
  };
});
console.log('world', JSON.stringify(summary));
if (errors.length > 0) console.log(`console errors:\n  ${errors.join('\n  ')}`);
await browser.close();
