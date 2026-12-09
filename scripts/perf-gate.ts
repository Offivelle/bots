/**
 * The performance gate: how much the 3D office draws, checked against budgets, so a change that
 * makes it heavier is seen before it ships.
 *
 *   pnpm exec tsx scripts/perf-gate.ts            check against scripts/perf-budgets.json
 *   pnpm exec tsx scripts/perf-gate.ts record     print today's numbers (to set budgets by hand)
 *   pnpm exec tsx scripts/perf-gate.ts fps        also measure pictures per second, in a real
 *                                                 Chrome window on this computer's graphics card
 *
 * What is checked needs no graphics card and is the same on every computer: draw calls,
 * triangles, textures and shapes held, the number of pixels drawn for a big sharp window, and
 * that nothing at all is drawn while the page is hidden. Pictures per second depend on the
 * computer, so they are only measured on request and compared with the budget for this Mac.
 *
 * Needs the web app built (`pnpm --filter @offivelle/web build`); uses a throwaway world.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { REPO, startWorld } from '../e2e/harness.ts';

const mode = process.argv[2] ?? 'check';
const LEVELS = ['low', 'medium', 'high'] as const;
type Level = (typeof LEVELS)[number];
interface Numbers {
  calls: number;
  triangles: number;
  textures: number;
  geometries: number;
  megapixels: number;
}
interface Budgets {
  levels: Record<Level, Numbers>;
  /** Pictures per second on the Mac the budgets were set on, at a maximized 4K window. */
  fps?: Partial<Record<Level, number>>;
}
const budgets = JSON.parse(readFileSync(join(REPO, 'scripts/perf-budgets.json'), 'utf8')) as Budgets;

const world = await startWorld();
const headed = mode === 'fps';
const browser = await chromium.launch({ channel: 'chrome', headless: !headed });
const failures: string[] = [];
try {
  await world.setUpCompany();
  for (const [name, positionId] of [
    ['Sam', 'software-engineer'],
    ['Mia', 'software-engineer'],
    ['Leo', 'software-engineer'],
  ])
    await world.call('POST', '/v1/agents', { name, departmentId: 'engineering', positionId });
  for (const level of LEVELS) {
    // A big, sharp window: 2560×1440 at two device pixels per point (as a 5K screen shows it).
    const page = await browser.newPage({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 2 });
    await page.addInitScript((q) => {
      localStorage.setItem('mw-quality', q);
      localStorage.setItem('mw-settings', JSON.stringify({ autoQuality: false, v: 2 }));
    }, level);
    await page.goto(world.link);
    await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await page.goto(`${world.link.split('?')[0]}?cam=overview&fx=0`);
    await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    // biome-ignore lint/suspicious/noExplicitAny: the office's read-only counters
    await page.waitForFunction(() => ((window as any).__office?.frames() ?? 0) > 30, undefined, {
      timeout: 120_000,
    });
    await page.waitForTimeout(headed ? 6000 : 2500);
    const got = await page.evaluate(() => {
      // biome-ignore lint/suspicious/noExplicitAny: the office's read-only counters
      const o = (window as any).__office;
      const [w, h] = o.canvas();
      return {
        calls: o.calls(),
        triangles: o.triangles(),
        textures: o.textures(),
        geometries: o.geometries(),
        megapixels: Math.round((w * h) / 10_000) / 100,
        quality: o.quality(),
      };
    });
    if (got.quality !== level) failures.push(`${level}: the office is drawing at “${got.quality}”`);
    const { quality: _q, ...numbers } = got;
    console.log(level.padEnd(7), JSON.stringify(numbers));
    if (mode !== 'record') {
      const budget = budgets.levels[level];
      for (const key of Object.keys(budget) as Array<keyof Numbers>)
        if (numbers[key] > budget[key])
          failures.push(`${level}: ${key} is ${numbers[key]}, over the budget of ${budget[key]}`);
    }
    if (headed) {
      // Pictures per second over five seconds, with the window in front and everything this
      // level draws (the counters above were read with the effects off; here they are on).
      await page.goto(`${world.link.split('?')[0]}?cam=overview`);
      await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
      await page.bringToFront();
      await page.waitForTimeout(6000);
      const fps = await page.evaluate(async () => {
        // biome-ignore lint/suspicious/noExplicitAny: the office's read-only counters
        const o = (window as any).__office;
        const a = o.frames();
        const t0 = performance.now();
        await new Promise((r) => setTimeout(r, 5000));
        return Math.round(((o.frames() - a) / (performance.now() - t0)) * 10_000) / 10;
      });
      console.log(level.padEnd(7), `${fps} pictures a second`);
      const least = budgets.fps?.[level];
      if (least && fps < least) failures.push(`${level}: ${fps} pictures a second, under ${least}`);
    }
    // Hidden: not one picture is drawn.
    // (As text: the page must get this exactly as written.)
    const drawnWhileHidden = (await page.evaluate(`(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get() { return true; } });
      await new Promise((r) => setTimeout(r, 300));
      const a = window.__office.frames();
      await new Promise((r) => setTimeout(r, 1500));
      return window.__office.frames() - a;
    })()`)) as number;
    if (drawnWhileHidden > 0)
      failures.push(`${level}: ${drawnWhileHidden} pictures were drawn while the page was hidden`);
    await page.close();
  }
} finally {
  await browser.close();
  await world.stop();
}
if (failures.length) {
  console.error(`\nOVER BUDGET:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(mode === 'record' ? '\n(recorded; nothing was compared)' : '\nwithin every budget');
