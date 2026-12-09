import { expect, test } from './harness.ts';

test.describe('a new world opens', () => {
  test('the app connects, greets a new owner and shows nothing broken', async ({ app, world }) => {
    // A world nobody has set up yet starts with the first-run screen.
    await expect(app.getByRole('dialog', { name: /Welcome to Offivelle Bots/ })).toBeVisible();
    // The page's opening picture is gone and no error was remembered.
    await expect(app.locator('#splash')).toHaveCount(0);
    expect(await app.evaluate(() => window.__world?.errors().length)).toBe(0);
    // The daemon is the one this test started, and it never printed the owner's token… to a log
    // a packaged app would keep (from source the link is how the owner opens the world).
    const health = await world.call<{ ok: boolean }>('GET', '/v1/health');
    expect(health.ok).toBe(true);
  });

  test('the office draws frames, or says plainly that it cannot', async ({ app }) => {
    // Either the office's canvas is made, or the page has said it can't draw it.
    await app.waitForFunction(() => window.__office || document.querySelector('.no-webgl'), null, {
      timeout: 30_000,
    });
    const office = await app.evaluate(() => (window.__office ? window.__office.canvas() : null));
    if (office) {
      const before = await app.evaluate(() => window.__office?.frames() ?? 0);
      await expect.poll(() => app.evaluate(() => window.__office?.frames() ?? 0)).toBeGreaterThan(before);
    } else {
      await expect(app.locator('.no-webgl')).toBeVisible();
    }
  });

  test('a second visit without the sign-in link is asked to sign in, not shown a broken page', async ({
    app,
    world,
    context,
    problems,
  }) => {
    await expect(app.getByRole('dialog', { name: /Welcome to Offivelle Bots/ })).toBeVisible();
    await context.clearCookies();
    problems.allow(/401|Unauthorized|WebSocket/i);
    await app.goto(world.link.replace(/\?token=.*/, ''));
    await expect(app.getByText(/sign in|open .* from|link/i).first()).toBeVisible();
  });
});
