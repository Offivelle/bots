import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, REPO, test } from './harness.ts';

/** A bot's own computer, with stand-ins for the container program and the machine itself. */
test.use({
  worldOptions: {
    env: {
      OFFIVELLE_BOX_RUNTIME: `${process.execPath} ${join(REPO, 'apps/daemon/test/fake-box-runtime.mjs')}`,
      FAKE_CONTAINER_DIR: mkdtempSync(join(tmpdir(), 'mw-e2e-box-')),
      OFFIVELLE_BOX_IMAGE: 'stand-in',
    },
  },
});

test('the owner gives a bot a computer, watches its screen, takes it over and gives it back', async ({
  app,
  world,
}) => {
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');

  // In the bot's settings: one switch, with what it means in plain words.
  await app.evaluate(() => window.__world?.store.setState({ selectedAgentId: 'ceo' }));
  const card = app.locator('.card');
  await card
    .getByRole('button', { name: /Settings|Edit/ })
    .first()
    .click();
  const own = app.getByRole('group').filter({ hasText: 'A computer of its own' });
  await expect(own).toContainText('Nothing of yours is in it: no files, no logins.');
  // (The tick follows the saved setting, so it is clicked and then awaited.)
  await own.getByLabel('A computer of its own').click();
  await expect(own.getByLabel('A computer of its own')).toBeChecked();
  await expect(own.getByLabel('Ask me before it opens pages, clicks or types there')).not.toBeChecked();

  // On its Screen: off until it is needed; the owner can start it.
  await app.evaluate(() =>
    window.__world?.store.setState({ selectedAgentId: 'ceo', dialog: 'screen' as never }),
  );
  const screen = app.getByRole('dialog', { name: /’s screen$/ });
  await screen.getByRole('tab', { name: /’s computer$/ }).click();
  await expect(screen.getByText(/computer is off\. It starts by itself when/)).toBeVisible();
  await screen.getByRole('button', { name: 'Start it now' }).click();

  // Its screen, live: watching does not pause the bot.
  const view = screen.frameLocator('iframe.screen-computer-view');
  await expect(view.getByRole('heading', { name: 'The bot’s screen' })).toBeVisible({ timeout: 20_000 });
  await expect(view.locator('#mode')).toHaveText('watching');
  await expect(screen.getByText(/You are watching\. .+ is not paused by this\./)).toBeVisible();

  // Take over: the owner has the mouse and keyboard, and from now on the bot asks first there.
  await screen.getByRole('button', { name: 'Take over' }).click();
  await expect(view.locator('#mode')).toHaveText('in control');
  await expect(
    screen.getByText(/You are using it\. .+ can look, but not open pages, click or type\./),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const { state } = await world.call<{ state: { agents: Record<string, { computer?: string }> } }>(
        'GET',
        '/v1/state',
      );
      return state.agents.ceo?.computer;
    })
    .toBe('box-ask');
  await screen.getByRole('button', { name: 'Give it back' }).click();
  await expect(view.locator('#mode')).toHaveText('watching');

  await screen.getByRole('button', { name: 'Switch it off' }).click();
  await expect(screen.getByText(/computer is off/)).toBeVisible();
});
