/**
 * Pictures and the short loop for the website, taken from the web demo (the sample company —
 * never anyone's real data): `pnpm demo:dev` in one terminal, then `pnpm launch:capture`.
 *   → apps/site/public/media/{hero,tour,chat,screen,approval,celebrate,phone,og}.jpg and hero.mp4
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from '@playwright/test';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

const BASE = process.env.DEMO_URL ?? 'http://localhost:7431/';
const OUT = join(REPO_ROOT, 'apps/site/public/media');
const LOOK = { theme: 'golden', mode: 'dark', timeOfDay: 'noon', autopilotDelay: 0 };

type Store = { getState(): Record<string, unknown>; setState(p: Record<string, unknown>): void };
declare global {
  interface Window {
    __world?: { store: Store };
  }
}

async function open(
  browser: Browser,
  viewport: { width: number; height: number },
  phone = false,
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: phone ? 3 : 1,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  });
  await ctx.addInitScript((look) => localStorage.setItem('mw-settings', JSON.stringify(look)), LOOK);
  const page = await ctx.newPage();
  await page.goto(`${BASE}?cam=overview`);
  await page.waitForSelector('.loader', { state: 'detached', timeout: 60_000 });
  return page;
}

const shot = (page: Page, name: string) =>
  page
    .screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 84 })
    .then(() => console.log(`· ${name}.jpg`));

/** Waits (up to `ms`) until something is on screen. */
const until = (page: Page, fn: string, ms = 90_000) =>
  page.waitForFunction(fn, null, { timeout: ms, polling: 100 });

/** Records the tab (the office and whatever floats over it) for `seconds`. */
async function record(page: Page, seconds: number): Promise<Buffer> {
  const b64 = await page.evaluate(async (seconds) => {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: false,
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions);
    const rec = new MediaRecorder(stream, {
      mimeType: 'video/mp4;codecs=avc1.640028',
      videoBitsPerSecond: 1_800_000,
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start(500);
    await new Promise((r) => setTimeout(r, seconds * 1000));
    const stopped = new Promise((r) => {
      rec.onstop = r;
    });
    rec.stop();
    await stopped;
    for (const t of stream.getTracks()) t.stop();
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, seconds);
  return Buffer.from(b64, 'base64');
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--use-angle=metal', '--auto-accept-this-tab-capture'],
});

// The office at work: wait for people talking.
const page = await open(browser, { width: 1600, height: 900 });
await until(page, "document.querySelectorAll('.say').length >= 2");
await page.waitForTimeout(400);
await shot(page, 'hero');

// The CEO's conversation.
await page.getByRole('button', { name: /Talk to/ }).click();
await page.waitForTimeout(1500);
await shot(page, 'chat');
await page.keyboard.press('Escape');

// A bot's Screen: Sam's plan, his steps in plain words, and the shop page he built.
await until(
  page,
  "(window.__world?.store.getState().feed ?? []).some((e) => e.agentId === 'sam' && e.kind === 'receipt')",
);
await page.evaluate(() => window.__world?.store.setState({ selectedAgentId: 'sam', dialog: 'screen' }));
await page.waitForTimeout(2500);
await shot(page, 'screen');
await page.evaluate(() => window.__world?.store.setState({ selectedAgentId: null, dialog: null }));
await page.waitForTimeout(400);

// Someone waits at the front desk for the owner's OK.
await until(
  page,
  "Object.values(window.__world.store.getState().world.approvals).some((a) => a.status === 'pending')",
);
await page.evaluate(() => {
  const s = window.__world?.store;
  const n = (s?.getState().cameraNonce as number) ?? 0;
  s?.setState({ focusRoomId: 'lobby', cameraNonce: n + 1 });
});
// They walk to the front desk (the demo holds a request for 12 s).
await page.waitForTimeout(9500);
await shot(page, 'approval');

// A finished task.
await page.evaluate(() => {
  const s = window.__world?.store;
  const n = (s?.getState().cameraNonce as number) ?? 0;
  s?.setState({ focusRoomId: null, cameraNonce: n + 1 });
});
await until(page, "!!document.querySelector('.toast') && !!document.querySelector('.confetti-bit')");
await page.waitForTimeout(250);
await shot(page, 'celebrate');

// The social preview: the office with a title over it.
await page.setViewportSize({ width: 1200, height: 630 });
await page.evaluate(() => {
  const card = document.createElement('div');
  card.id = 'og-title';
  card.innerHTML = '<b>Offivelle Bots</b><span>Your AI team, in an office you can watch.</span>';
  card.setAttribute(
    'style',
    'position:fixed;left:48px;bottom:48px;z-index:2000;padding:22px 28px;border-radius:22px;background:rgba(18,20,25,.82);color:#fff;font:600 22px -apple-system,system-ui;display:flex;flex-direction:column;gap:6px;box-shadow:0 10px 40px rgba(0,0,0,.4)',
  );
  card.querySelector('b')?.setAttribute('style', 'font-size:44px;letter-spacing:-.02em;color:#e9b44c');
  document.body.append(card);
  for (const sel of ['.topbar', '.left', '.feed', '.demo-banner', '.camera-dock', '.toasts'])
    for (const el of document.querySelectorAll<HTMLElement>(sel)) el.style.visibility = 'hidden';
});
await page.waitForTimeout(600);
await shot(page, 'og');
await page.close();

// The website's loop: the tour on its own (the HUD fades), 720p.
const loop = await open(browser, { width: 1280, height: 720 });
await loop.waitForTimeout(6000);
await loop.evaluate(() => window.__world?.store.setState({ autopilot: true, camera: 'tour' }));
await loop.waitForTimeout(3000);
await shot(loop, 'tour');
writeFileSync(join(OUT, 'hero.mp4'), await record(loop, 14));
console.log('· hero.mp4');
await loop.close();

// On a phone.
const phone = await open(browser, { width: 390, height: 844 }, true);
await until(phone, "document.querySelectorAll('.say').length >= 1");
await shot(phone, 'phone');

await browser.close();
