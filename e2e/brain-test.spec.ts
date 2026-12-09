import { expect, test } from './harness.ts';

test('“Test it” asks the brain one real question: it answers, or the reason is given in plain words', async ({
  app,
  world,
}) => {
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await app.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = app.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Brains' }).click();

  await settings.locator('.brain-card:has(strong:text-is("Claude"))').click();
  await expect(settings.getByText(/Asks Claude one tiny question/)).toBeVisible();
  await settings.getByRole('button', { name: 'Test it' }).click();
  await expect(settings.getByRole('status')).toContainText(
    /Claude answered in [\d.]+ seconds\. It is ready for work\./,
  );

  // The sign-in still looks fine, but the plan's limit is used up: said plainly, with nothing technical.
  world.setClaude({ fail: 'Claude AI usage limit reached|1790000000' });
  await settings.getByRole('button', { name: 'Test it' }).click();
  await expect(settings.locator('.brain-test').getByRole('alert')).toHaveText(
    'Your Claude plan’s limit is used up for now. It works again when the limit starts over; nothing is wrong with the setup.',
  );

  // ChatGPT with a model the plan does not include (the most common first failure there).
  world.setCodex({ fail: "The 'gpt-6-pro' model is not supported when using Codex with a ChatGPT account." });
  await settings.locator('.brain-card:has(strong:text-is("ChatGPT"))').click();
  await settings.getByRole('button', { name: 'Test it' }).click();
  await expect(settings.locator('.brain-test').getByRole('alert')).toHaveText(
    'Your ChatGPT plan does not include the model that is chosen. Pick another model in Brains.',
  );
});
