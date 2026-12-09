import { expect, test } from '@playwright/test';
import { startWorld } from './harness.ts';

/**
 * Several companies on one computer: every project is a world with its own daemon on its own
 * ports, all on localhost — and a browser sends localhost's cookies to every port. Each world's
 * sign-in cookie carries its id, so opening one project never signs you out of another.
 */
test('two projects on one computer keep their own sign-ins', async ({ page }) => {
  const first = await startWorld();
  const other = await startWorld({ env: { OFFIVELLE_WORLD_ID: 'k3v9qa' } });
  const status = () => page.evaluate(async () => (await fetch('/v1/state')).status);
  try {
    await page.goto(first.link);
    await expect.poll(status, { timeout: 30_000 }).toBe(200);
    await page.goto(other.link);
    await expect.poll(status, { timeout: 30_000 }).toBe(200);

    // Back to the first project, without its sign-in link: still signed in.
    await page.goto(new URL('/', first.link).href);
    await expect.poll(status, { timeout: 30_000 }).toBe(200);
    // …and the other one too.
    await page.goto(new URL('/', other.link).href);
    await expect.poll(status, { timeout: 30_000 }).toBe(200);

    const names = (await page.context().cookies()).map((c) => c.name).sort();
    expect(names).toEqual(expect.arrayContaining(['mw_admin', 'mw_admin_k3v9qa']));
    expect((await other.call<{ ok: boolean; world?: string }>('GET', '/v1/health')).world).toBe('k3v9qa');
  } finally {
    await first.stop();
    await other.stop();
  }
});
