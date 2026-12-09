/**
 * The home page's still pictures, taken from the built page's own live office:
 *   pnpm site:build && pnpm site:stills   → apps/site/public/media/scene-<1–8>-<dark|light>-<wide|tall>.webp
 * then `pnpm site:build` again to publish them. Run it when the office or the scenes change.
 *
 * They show first (within a second, before the 3D office arrives), and instead of it where it
 * can't run (no WebGL, Reduce Motion, Save Data). Each is the scene's exact camera and light,
 * people at their places, with nothing over the office (the page's `?still` mode).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { serve } from './serve.ts';

const PORT = Number(process.env.PORT ?? 7653);
const OUT = join(import.meta.dirname, 'public/media');
/** Wide: a desktop's screen, sharp on Retina. Tall: a phone. */
const LAYOUTS = {
  wide: { viewport: { width: 1440, height: 900 }, scale: 1.5, mobile: false },
  tall: { viewport: { width: 390, height: 844 }, scale: 2, mobile: true },
} as const;
/** WebP quality: small enough to show within a second, fine for a picture behind glass. */
const QUALITY = 0.72;

const server = await serve(PORT);
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

async function webp(page: Page, png: Buffer): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ data, quality }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d')?.drawImage(img, 0, 0);
      return canvas.toDataURL('image/webp', quality).split(',')[1] ?? '';
    },
    { data: png.toString('base64'), quality: QUALITY },
  );
  return Buffer.from(b64, 'base64');
}

mkdirSync(OUT, { recursive: true });
for (const scheme of ['dark', 'light'] as const) {
  for (const [layout, opts] of Object.entries(LAYOUTS)) {
    const context = await browser.newContext({
      viewport: opts.viewport,
      deviceScaleFactor: opts.scale,
      colorScheme: scheme,
      reducedMotion: 'no-preference',
      ...(opts.mobile ? { isMobile: true, hasTouch: true } : {}),
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/?still&office=live`);
    await page.waitForFunction(() => document.documentElement.dataset.office === 'live', null, {
      timeout: 90_000,
    });
    for (let scene = 1; scene <= 8; scene++) {
      await page.evaluate((n) => {
        const s = document.querySelectorAll<HTMLElement>('.scene')[n - 1];
        if (s) window.scrollTo({ top: s.getBoundingClientRect().top + window.scrollY, behavior: 'instant' });
      }, scene);
      // The day jumps to the scene's moment, people take their places, a word or two is said.
      await page.waitForTimeout(scene === 1 ? 2500 : 4500);
      const png = await page.screenshot({ type: 'png' });
      const name = `scene-${scene}-${scheme}-${layout}.webp`;
      const file = await webp(page, png);
      writeFileSync(join(OUT, name), file);
      console.log(`· ${name} (${Math.round(file.byteLength / 1024)} KB)`);
    }
    await context.close();
  }
}
await browser.close();
server.close();
