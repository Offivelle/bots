/**
 * The launch film (~70 s, 1080p): a day at the sample company in the web demo, with title cards.
 * `pnpm demo:dev` in one terminal, then `pnpm launch:film` → launch/out/offivelle-film.mp4
 * (not kept in git: it's big; make it again any time).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { REPO_ROOT } from '../packages/runtime/src/index.ts';

const BASE = process.env.DEMO_URL ?? 'http://localhost:7431/';
const OUT = join(REPO_ROOT, 'launch/out');
const site = JSON.parse(readFileSync(join(REPO_ROOT, 'apps/site/site.config.json'), 'utf8')) as {
  url: string;
};
const domain = (process.env.SITE_URL ?? site.url).replace(/^https?:\/\//, '').replace(/\/$/, '');

type Store = { getState(): Record<string, unknown>; setState(p: Record<string, unknown>): void };
declare global {
  interface Window {
    __world?: { store: Store };
  }
}

const CSS = `
  .film-card { position: fixed; inset: 0; z-index: 5000; display: grid; place-items: center; text-align: center;
    background: radial-gradient(ellipse at 50% 40%, #1d2129, #0d0f13 70%); color: #fff;
    font-family: -apple-system, BlinkMacSystemFont, system-ui; transition: opacity .8s ease; }
  .film-card b { display: block; font-size: 120px; letter-spacing: -.04em; color: #e9b44c; }
  .film-card span { display: block; margin-top: 12px; font-size: 40px; font-weight: 600; color: #e6e8ee; }
  .film-card small { display: block; margin-top: 34px; font-size: 26px; color: #9aa1ad; }
  .film-line { position: fixed; left: 50%; top: 104px; z-index: 5000; transform: translateX(-50%);
    padding: 18px 34px; border-radius: 999px; background: rgba(14,16,20,.82); color: #fff;
    font: 650 36px -apple-system, BlinkMacSystemFont, system-ui; letter-spacing: -.01em; white-space: nowrap;
    box-shadow: 0 12px 40px rgba(0,0,0,.45); transition: opacity .6s ease; }
  .film-hide { opacity: 0 !important; }
  .demo-banner, .demo-soon, .screen-demo-note, .toasts { display: none !important; }
`;

async function card(page: Page, html: string, ms: number) {
  await page.evaluate((html) => {
    const el = document.createElement('div');
    el.className = 'film-card film-hide';
    el.id = 'film-card';
    el.innerHTML = html;
    document.body.append(el);
    requestAnimationFrame(() => el.classList.remove('film-hide'));
  }, html);
  await page.waitForTimeout(ms);
  await page.evaluate(() => {
    const el = document.getElementById('film-card');
    el?.classList.add('film-hide');
    setTimeout(() => el?.remove(), 900);
  });
}

async function line(page: Page, text: string | null) {
  await page.evaluate((text) => {
    let el = document.getElementById('film-line');
    if (!text) {
      el?.classList.add('film-hide');
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'film-line';
      el.className = 'film-line film-hide';
      document.body.append(el);
    }
    el.textContent = text;
    requestAnimationFrame(() => el?.classList.remove('film-hide'));
  }, text);
}

const camera = (page: Page, patch: Record<string, unknown>) =>
  page.evaluate((patch) => {
    const s = window.__world?.store;
    const n = (s?.getState().cameraNonce as number) ?? 0;
    s?.setState({ cameraNonce: n + 1, ...patch });
  }, patch);

const waitFor = (page: Page, fn: string, ms: number) =>
  page.waitForFunction(fn, null, { timeout: ms, polling: 100 }).then(
    () => true,
    () => false,
  );

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--use-angle=metal', '--auto-accept-this-tab-capture'],
});
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
// tsx names inline functions with a helper the page doesn't have: give it a no-op one.
await ctx.addInitScript({ content: 'window.__name = (f) => f;' });
await ctx.addInitScript(() =>
  localStorage.setItem(
    'mw-settings',
    JSON.stringify({ theme: 'golden', mode: 'dark', timeOfDay: 'noon', autopilotDelay: 0 }),
  ),
);
const page = await ctx.newPage();
// A workday morning on every clock in the picture.
const morning = new Date();
morning.setHours(9, 2, 0, 0);
await page.clock.setSystemTime(morning);
await page.goto(`${BASE}?cam=overview`);
await page.waitForSelector('.loader', { state: 'detached', timeout: 60_000 });
await page.addStyleTag({ content: CSS });

// Start recording the tab, then play the film.
await page.evaluate(() => {
  const w = window as unknown as { __film: { done: Promise<string>; stop: () => void } };
  let stop = () => {};
  const done = navigator.mediaDevices
    .getDisplayMedia({
      video: { frameRate: 30 },
      audio: false,
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions)
    .then(
      (stream) =>
        new Promise<string>((resolve) => {
          const rec = new MediaRecorder(stream, {
            mimeType: 'video/mp4;codecs=avc1.640028',
            videoBitsPerSecond: 7_000_000,
          });
          const chunks: Blob[] = [];
          rec.ondataavailable = (e) => chunks.push(e.data);
          rec.onstop = async () => {
            for (const t of stream.getTracks()) t.stop();
            const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
            let s = '';
            for (let i = 0; i < bytes.length; i += 0x8000)
              s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            resolve(btoa(s));
          };
          stop = () => rec.stop();
          rec.start(1000);
        }),
    );
  w.__film = { done, stop: () => stop() };
});
await page.waitForTimeout(300);

await card(
  page,
  '<div><b>Offivelle Bots</b><span>Watch what your AI team is really doing.</span></div>',
  3800,
);
await line(page, 'Tell your CEO what you need.');
await page.waitForTimeout(6500);
await page.getByRole('button', { name: /Talk to/ }).click();
await line(page, 'They plan it, and hand out the work.');
await page.waitForTimeout(6000);
await page.keyboard.press('Escape');
await line(page, 'Research, writing, code, customer emails.');
await page.evaluate(() => window.__world?.store.setState({ autopilot: true, camera: 'tour' }));
await page.waitForTimeout(11000);
await page.evaluate(() => window.__world?.store.setState({ autopilot: false, camera: 'free' }));
await camera(page, { focusRoomId: null });
// A bot's Screen: the plan it ticks off, its steps in plain words, and the page it built.
const built = await waitFor(
  page,
  "(window.__world?.store.getState().feed ?? []).some((e) => e.agentId === 'sam' && e.kind === 'receipt')",
  25_000,
);
if (built) {
  await page.evaluate(() => window.__world?.store.setState({ selectedAgentId: 'sam', dialog: 'screen' }));
  await line(page, 'Watch every step, in plain words.');
  await page.waitForTimeout(7500);
  await page.evaluate(() => window.__world?.store.setState({ selectedAgentId: null, dialog: null }));
}
const asking = await waitFor(
  page,
  "Object.values(window.__world.store.getState().world.approvals).some((a) => a.status === 'pending')",
  20_000,
);
if (asking) {
  await camera(page, { focusRoomId: 'lobby' });
  await line(page, 'Nothing risky happens without your OK.');
  await page.waitForTimeout(8000);
  await camera(page, { focusRoomId: null });
}
await line(page, 'Every job ends with a receipt. Every win, celebrated.');
await waitFor(page, "!!document.querySelector('.confetti-bit')", 15_000);
await page.waitForTimeout(4000);
await line(page, 'Your own Claude or ChatGPT plan. Your work stays on your computer.');
await page.waitForTimeout(5500);
await line(page, null);
await card(
  page,
  `<div><b>Offivelle Bots</b><span>Free and open source.</span><small>${domain}</small></div>`,
  4500,
);

const b64 = await page.evaluate(() => {
  const w = window as unknown as { __film: { done: Promise<string>; stop: () => void } };
  w.__film.stop();
  return w.__film.done;
});
const file = join(OUT, 'offivelle-film.mp4');
writeFileSync(file, Buffer.from(b64, 'base64'));
console.log(`· ${file} (${(Buffer.byteLength(b64, 'base64') / 1e6).toFixed(1)} MB)`);
await browser.close();
