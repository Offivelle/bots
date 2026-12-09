import { expect, test } from './harness.ts';

test.describe('crash reports', () => {
  // This copy of the app has an address for reports (nothing listens there: none is sent in this test).
  test.use({ worldOptions: { env: { OFFIVELLE_REPORT_URL: 'http://127.0.0.1:9/v1/report' } } });

  test('are asked about once, show exactly what would be sent, and "No" means no', async ({ app, world }) => {
    await world.setUpCompany();
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    // Nothing has crashed: nothing is asked.
    await expect(app.getByRole('alertdialog', { name: 'Send crash reports?' })).toHaveCount(0);

    // A screen fails to draw (as the app's own error screen reports it).
    await world.call('POST', '/v1/crashes', {
      where: 'panel',
      what: 'TypeError: Cannot read properties of undefined\n    at TasksPanel (app.js:10:5)',
    });
    await app.reload();
    const ask = app.getByRole('alertdialog', { name: 'Send crash reports?' });
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('no messages, files, names or keys');
    await ask.getByRole('button', { name: 'See what would be sent' }).click();
    await expect(ask.locator('.crash-what')).toContainText('TypeError: Cannot read properties of undefined');
    await expect(ask.locator('.crash-what')).toContainText('screen:panel');

    await ask.getByRole('button', { name: 'No', exact: true }).click();
    await expect(ask).toHaveCount(0);
    // Asked once: not again after a reload, not after another crash; and nothing is kept.
    await world.call('POST', '/v1/crashes', { where: 'panel', what: 'Error: another one' });
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await expect(app.getByRole('alertdialog', { name: 'Send crash reports?' })).toHaveCount(0);
    expect(await world.call('GET', '/v1/crashes')).toMatchObject({ choice: 'off', waiting: [] });

    // The answer can be changed in Settings → Privacy.
    await app.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = app.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'Privacy' }).click();
    const crashSwitch = settings.getByRole('switch', { name: 'Send crash reports' });
    await expect(crashSwitch).not.toBeChecked();
    await crashSwitch.click();
    await expect
      .poll(async () => (await world.call<{ choice: string }>('GET', '/v1/crashes')).choice)
      .toBe('on');
  });
});
