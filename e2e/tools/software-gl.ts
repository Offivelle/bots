/**
 * How the app behaves on a computer that draws without a graphics card (a virtual machine, a
 * remote desktop, the Ubuntu and Windows test machines): starts a throwaway world, opens it in
 * Chrome with software drawing, and prints which drawing program the page got, which view it
 * opened in, how long the first screen took and how many frames a second the office draws.
 *
 *   pnpm exec tsx e2e/tools/software-gl.ts [office|chat] [cpu-slowdown]
 *
 * `office` forces the 3D view (what a person gets after switching to it); the number slows the
 * page's processor down by that factor, to stand in for a small machine.
 */
import { chromium } from '@playwright/test';
import { startWorld } from '../harness.ts';

async function main() {
  const force = process.argv[2] === 'office' || process.argv[2] === 'chat' ? process.argv[2] : '';
  const slow = Number(process.argv[3] ?? process.argv[2]) || 1;
  const world = await startWorld();
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    if (process.env.QUALITY) {
      await page.addInitScript(
        `try { localStorage.setItem('mw-quality', '${process.env.QUALITY}'); } catch {}`,
      );
    }
    if (force) {
      await page.addInitScript(
        `try { localStorage.setItem('mw-settings', JSON.stringify({ view: '${force}', v: 2 })); } catch {}`,
      );
    }
    if (slow > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    }
    const t0 = Date.now();
    await page.goto(world.link);
    await page.waitForFunction(`window.__world?.store.getState().connection === 'live'`, null, {
      timeout: 120_000,
    });
    const live = Date.now() - t0;
    await page.getByRole('dialog', { name: /Welcome to Offivelle Bots/ }).waitFor({ timeout: 120_000 });
    const welcome = Date.now() - t0;
    const info = (await page.evaluate(`(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        renderer: gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'none',
        view: document.querySelector('.app.view-chat') ? 'chat' : 'office',
        quality: window.__office ? window.__office.quality() : '',
        frames: window.__office ? window.__office.frames() : 0,
      };
    })()`)) as { renderer: string; view: string; quality: string; frames: number };
    await page.waitForTimeout(10_000);
    const after = (await page.evaluate(
      `({ frames: window.__office ? window.__office.frames() : 0, quality: window.__office ? window.__office.quality() : '' })`,
    )) as { frames: number; quality: string };
    // How long the page takes to answer while the office is drawing: two of its own frames, which
    // is what a click waits for.
    const c0 = Date.now();
    await page.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`);
    console.log(
      JSON.stringify(
        {
          renderer: info.renderer,
          view: info.view,
          quality: `${info.quality} → ${after.quality}`,
          connectedMs: live,
          welcomeMs: welcome,
          framesPerSecond: Math.round((after.frames - info.frames) / 10),
          answerMs: Date.now() - c0,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    await world.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
