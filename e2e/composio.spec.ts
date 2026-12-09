import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import { expect, REPO, test } from './harness.ts';

/** A stand-in Composio (apps/daemon/test/fake-composio.mjs) on a port of this worker's own. */
const PORT = 46_000 + Math.floor(Math.random() * 1500);
const KEY = 'ak_e2e_composio_key_0123456789';
const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#c33"/></svg>';

test.use({ worldOptions: { env: { OFFIVELLE_COMPOSIO_URL: `http://127.0.0.1:${PORT}` } } });

test.describe('apps through Composio', () => {
  let composio: ChildProcess;

  test.beforeAll(async () => {
    composio = spawn(
      process.execPath,
      [join(REPO, 'apps/daemon/test/fake-composio.mjs'), '--port', String(PORT), '--key', KEY],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await new Promise<void>((ready) => composio.stdout?.once('data', () => ready()));
  });
  test.afterAll(() => {
    composio?.kill();
  });

  test('a key is pasted once; then an app is searched, connected with one click in a new tab, and taken away again', async ({
    app,
    world,
    problems,
  }) => {
    // The wrong key on purpose: the browser notes the refused request.
    problems.allow(/400 \(Bad Request\) \(\/v1\/connectors\)/);
    await world.setUpCompany();
    await app.route('https://logos.example/**', (route) =>
      route.fulfill({ contentType: 'image/svg+xml', body: LOGO }),
    );
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await app.evaluate(() => window.__world?.store.setState({ dialog: 'apps' }));
    const apps = app.getByRole('dialog');
    await apps.getByPlaceholder(/Search apps/).fill('composio');
    await apps.getByRole('button', { name: /Composio/ }).click();

    // What it is, honestly, and three steps in plain words.
    await expect(apps.getByText(/passes through Composio/)).toBeVisible();
    await expect(apps.getByText(/Settings → Sessions & API Key and press Copy/)).toBeVisible();

    // A wrong key is refused in plain words, and nothing is connected.
    await apps.getByLabel('Your Composio key').fill('ak_wrong_key_0000000000');
    await apps.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(apps.getByText(/Composio did not accept this key/)).toBeVisible();

    await apps.getByLabel('Your Composio key').fill(KEY);
    await apps.getByRole('button', { name: 'Connect', exact: true }).click();

    // Straight to the apps: most used first, the retired one left out.
    const grid = apps.getByRole('region', { name: 'Apps through Composio' });
    await expect(grid.getByRole('listitem')).toHaveCount(3);
    await expect(grid.getByRole('listitem').filter({ hasText: 'Hacker News' })).toContainText(
      'Ready, no sign-in needed',
    );
    await grid.getByLabel('Search apps').fill('gma');
    await expect(grid.getByRole('listitem')).toHaveCount(1);

    // One click opens the app's sign-in on Composio's side; when it is done there, it shows here by itself.
    const [signIn] = await Promise.all([
      app.waitForEvent('popup'),
      grid.getByRole('button', { name: 'Connect Gmail' }).click(),
    ]);
    await expect(signIn.getByRole('heading', { name: 'Connected' })).toBeVisible();
    await signIn.close();
    const gmail = grid.getByRole('listitem').filter({ hasText: 'Gmail' });
    await expect(gmail.getByText('connected', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(grid.getByText(/Finish signing in in the new tab/)).toBeHidden();

    // The agents get three tools: find, read the details, do. Never the remote computer.
    await expect(apps.getByText('COMPOSIO_MULTI_EXECUTE_TOOL')).toBeVisible();
    await expect(apps.getByText(/REMOTE_BASH|MANAGE_CONNECTIONS/)).toHaveCount(0);
    // The key is not in what the app shows about the world.
    const { state } = await world.call<{ state: unknown }>('GET', '/v1/state');
    expect(JSON.stringify(state)).not.toContain(KEY);

    // And away again.
    app.once('dialog', (d) => void d.accept());
    await gmail.getByRole('button', { name: 'Disconnect Gmail' }).click();
    await expect(grid.getByRole('button', { name: 'Connect Gmail' })).toBeVisible();
  });
});
