import { expect, test } from './harness.ts';

test('the Library has programs: what each one is for, in plain words', async ({ app, world }) => {
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await app.evaluate(() => window.__world?.store.setState({ dialog: 'library' }));
  const library = app.getByRole('dialog');
  await library.getByRole('tab', { name: /^Programs/ }).click();
  // (Opening one downloads it to check it, so this test only looks at the shelf.)
  await expect(library.locator('.lib-card')).toHaveCount(2);
  await expect(library.locator('.lib-card', { hasText: 'Pandoc document converter' })).toContainText(
    'Turns a document into another kind',
  );
  await expect(library.locator('.lib-card', { hasText: 'jq data reader' })).toContainText('It only reads');
});

test('where a computer has no safety box, the Library says so before anything is installed', async ({
  app,
  world,
}) => {
  await world.setUpCompany();
  // This computer has a box (or the real reason would already be there): answer as a Windows PC does.
  await app.route('**/v1/library', async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as Record<string, unknown>;
    await route.fulfill({
      response: answer,
      json: { ...body, noBox: 'Windows has no safety box for programs yet.' },
    });
  });
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await app.evaluate(() => window.__world?.store.setState({ dialog: 'library' }));
  const library = app.getByRole('dialog');
  await expect(library.getByRole('note')).toHaveText(
    /Windows has no safety box for programs yet\. What needs it stays off here: tools and programs that run directly on this computer\. Everything else in the Library works as usual\./,
  );
  // The shelf is still there to look at.
  await library.getByRole('tab', { name: /^Programs/ }).click();
  await expect(library.locator('.lib-card')).toHaveCount(2);
});
