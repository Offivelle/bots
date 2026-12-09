import { expect, test } from './harness.ts';

test.describe('people, keys and the record of changes', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('the owner invites someone, changes their role, removes them, and reads who changed what', async ({
    app,
  }) => {
    await app.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = app.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'People & activity' }).click();
    await expect(settings.getByText('Only you so far.')).toBeVisible();

    // Invite: a link to pass on, which works once.
    await settings.getByRole('textbox', { name: 'Name of the person to invite' }).fill('Mia');
    await settings.getByRole('combobox', { name: 'Role', exact: true }).selectOption('manager');
    await expect(settings.getByText(/Also answers everyday requests/)).toBeVisible();
    await settings.getByRole('button', { name: 'Make the invitation link' }).click();
    const link = settings.locator('.invite-link');
    await expect(link).toContainText('The link for Mia');
    await expect(link.locator('code')).toContainText('/v1/members/join?code=');
    const people = settings.locator('.people-list li');
    await expect(people).toHaveCount(1);
    await expect(people.first()).toContainText('invited, has not opened the link yet');

    // Their role can be changed, and they can be removed (asked first).
    await people.first().getByRole('combobox', { name: 'Role of Mia' }).selectOption('viewer');
    await expect(people.first().getByRole('combobox', { name: 'Role of Mia' })).toHaveValue('viewer');
    await people.first().getByRole('button', { name: 'Remove' }).click();
    await people.first().getByRole('button', { name: 'No', exact: true }).click();
    await expect(people).toHaveCount(1);
    await people.first().getByRole('button', { name: 'Remove' }).click();
    await people.first().getByRole('button', { name: 'Yes, remove Mia' }).click();
    await expect(settings.getByText('Only you so far.')).toBeVisible();

    // The record says it in plain words, newest first, without technical names.
    await settings.getByRole('button', { name: 'Appearance' }).click();
    await settings.getByRole('button', { name: 'People & activity' }).click();
    const activity = settings.locator('.activity-list li');
    await expect(activity.first()).toContainText('You removed a person');
    await expect(settings.locator('.activity-list')).toContainText('You changed a person’s role');
    await expect(settings.locator('.activity-list')).toContainText('You invited a person');
    await expect(settings.locator('.activity-list')).not.toContainText('/v1/');
  });

  test('an API key goes in once and only its ending is ever shown; the plan stays the default', async ({
    app,
    world,
    problems,
  }) => {
    // The key that is not a key is refused by the daemon (400): that refusal is what is tested.
    problems.allow(/400/);
    await app.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = app.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'Brains' }).click();
    const claude = settings.locator('.set-group', { hasText: 'Claude with a key from Anthropic' });
    await expect(claude.getByText('None saved')).toBeVisible();
    await expect(claude.getByRole('switch', { name: 'Use the key for Claude' })).toBeDisabled();

    // Something that is not a key is refused in plain words.
    await claude.getByLabel('API key for Claude').fill('not-a-key-at-all');
    await claude.getByRole('button', { name: 'Save' }).click();
    await expect(settings.getByRole('alert')).toContainText('That is not an Anthropic API key');

    const key = 'sk-ant-api03-test-0123456789abcdefghij-ENDS';
    await claude.getByLabel('API key for Claude').fill(key);
    await claude.getByRole('button', { name: 'Save' }).click();
    await expect(claude.getByText(/Saved \(ends in .*ENDS\)/)).toBeVisible();
    // The field is empty again and the key is nowhere on the page.
    await expect(claude.getByLabel('API key for Claude')).toHaveValue('');
    await expect(settings.getByText(key)).toHaveCount(0);
    expect(JSON.stringify(await world.call('GET', '/v1/brains/keys'))).not.toContain('0123456789abcdefghij');

    // Still on the plan until the owner switches; removing the key puts it back to "none".
    await expect(claude.getByText('Claude uses your plan')).toBeVisible();
    await claude.getByRole('button', { name: 'Remove' }).click();
    await expect(claude.getByText('None saved')).toBeVisible();
  });
});

test('the Library has skills: what one teaches is shown before it is installed, and the chosen agent gets it', async ({
  app,
  world,
}) => {
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await app.evaluate(() => window.__world?.store.setState({ dialog: 'library' }));
  const library = app.getByRole('dialog');
  await library.getByRole('tab', { name: /^Skills/ }).click();
  await expect(library.locator('.lib-card')).toHaveCount(3);
  await library.locator('.lib-card', { hasText: 'Page check' }).click();
  // Before installing: what it teaches, that nothing runs, and whom to trust.
  await expect(library.getByText(/Teaches your agents the skill “page-check”/)).toBeVisible();
  await expect(library.getByText('Installing runs nothing')).toBeVisible();
  await expect(library.getByText(/only from people you trust/)).toBeVisible();

  // Installed for the CEO (the owner's choice): its next job has the skill in its own folder.
  const plan = await world.call<{ planId: string }>('POST', '/v1/library/inspect', {
    catalogId: 'offivelle.skill-page-check',
  });
  await world.call('POST', '/v1/library/install', { planId: plan.planId, settings: { agents: ['ceo'] } });
  await world.call('POST', '/v1/agents/ceo/chat', { content: 'hello' });
  await expect
    .poll(async () => (await world.call<{ busy: boolean }>('GET', '/v1/agents/ceo/story')).busy)
    .toBe(false);
  const { base } = await world.call<{ base: string }>('GET', '/v1/agents/ceo/preview');
  const skill = await fetch(`${world.api}${base}skills/page-check/SKILL.md`);
  expect(skill.status).toBe(200);
  expect(await skill.text()).toContain('# Page check');
});
