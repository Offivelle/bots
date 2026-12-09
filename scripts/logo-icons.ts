/**
 * Every bitmap of Offivelle Bots' logo (the gold door), made from the drawings in assets-src/brand:
 *   pnpm logo:icons
 * - offivelle-icon.svg (rounded) → the Mac PNG fallback, the phone app's icons, the website's tab icon
 * - offivelle-icon-square.svg (full bleed) → icons the phone rounds itself (Apple touch, maskable)
 * - offivelle-mono.svg (one colour) → the menu-bar template and the notification badge
 * The Mac app icon itself is apps/desktop/build/AppIcon.icon (Apple's layered Liquid Glass format,
 * made from the same shapes); this script doesn't touch it.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

const brand = join(REPO_ROOT, 'assets-src/brand');
const svg = (name: string) => readFileSync(join(brand, name), 'utf8');
const rounded = svg('offivelle-icon.svg');
const square = svg('offivelle-icon-square.svg');
const mono = svg('offivelle-mono.svg');
const white = mono.replaceAll('#000000', '#ffffff');

interface Out {
  file: string;
  size: number;
  svg: string;
  /** Space around the drawing, as a share of the size (the Mac's icon grid keeps 100 of 1024 free). */
  inset?: number;
}

const outputs: Out[] = [
  { file: 'apps/desktop/build/icon.png', size: 1024, svg: rounded, inset: 100 / 1024 },
  { file: 'apps/desktop/build/trayTemplate.png', size: 16, svg: mono },
  { file: 'apps/desktop/build/trayTemplate@2x.png', size: 32, svg: mono },
  { file: 'apps/web/public/icons/icon-192.png', size: 192, svg: rounded },
  { file: 'apps/web/public/icons/icon-512.png', size: 512, svg: rounded },
  { file: 'apps/web/public/icons/apple-touch-icon.png', size: 180, svg: square },
  { file: 'apps/web/public/icons/maskable-512.png', size: 512, svg: square },
  { file: 'apps/web/public/icons/badge-96.png', size: 96, svg: white },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const o of outputs) {
  const pad = Math.round((o.inset ?? 0) * o.size);
  await page.setViewportSize({ width: o.size, height: o.size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent"><div style="width:${o.size}px;height:${o.size}px;padding:${pad}px;box-sizing:border-box">${o.svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body></html>`,
  );
  await page.screenshot({
    path: join(REPO_ROOT, o.file),
    omitBackground: true,
    clip: { x: 0, y: 0, width: o.size, height: o.size },
  });
  console.log(`· ${o.file} (${o.size}×${o.size})`);
}
await browser.close();

// The website's logo and tab icon are the drawing itself.
copyFileSync(join(brand, 'offivelle-icon.svg'), join(REPO_ROOT, 'apps/site/src/favicon.svg'));
console.log('· apps/site/src/favicon.svg');
