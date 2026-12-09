import { expect, test } from './harness.ts';

test('Settings → Your data: back up now, and go back to a backup (the app restarts with it)', async ({
  app,
  world,
  problems,
}) => {
  // While the daemon restarts, the page's requests fail for a moment: that is the point.
  problems.allow(/WebSocket|Failed to fetch|ERR_CONNECTION|net::|fetch|50\d|offline/i);
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');

  await app.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = app.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Your data' }).click();
  const backups = settings.locator('.backup-list li');
  // (The app makes its own first backup half a minute after it starts: on a slow computer that
  // one is already here.)
  await expect(settings.getByText(/No backup yet/).or(backups.first())).toBeVisible();
  const before = await backups.count();
  await settings.getByRole('button', { name: 'Back up now' }).click();
  await expect(backups).toHaveCount(before + 1);

  // Something changes after the backup…
  await world.call('PATCH', '/v1/company', { name: 'Changed Afterwards' });
  await expect(app.getByText('Changed Afterwards').first()).toBeVisible();

  // …and the owner goes back. It asks first, because everything since is set aside.
  await backups.first().getByRole('button', { name: 'Go back to this' }).click();
  await backups.first().getByRole('button', { name: 'No', exact: true }).click();
  await backups.first().getByRole('button', { name: 'Go back to this' }).click();
  await backups.first().getByRole('button', { name: 'Yes, go back' }).click();
  await expect(settings.getByText(/restarts by itself/)).toBeVisible();

  // The app comes back by itself with the company as it was.
  await expect(app.getByText('Northwind Test').first()).toBeVisible({ timeout: 60_000 });
  await expect(app.getByText('Changed Afterwards')).toHaveCount(0);
  expect(world.log()).toContain('went back to the backup');
  // How it was before going back is kept as a backup too, so this can be taken back.
  const list = await world.call<{ backups: Array<{ name: string }> }>('GET', '/v1/backups');
  expect(list.backups.some((b) => b.name.startsWith('world-before-restore-'))).toBe(true);
  expect(list.backups).toHaveLength(before + 2);
});
