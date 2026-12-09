import { expect, test } from './harness.ts';

test.describe('the Map', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('shows what the company knows about as a picture: groups first, then what one thing is connected to', async ({
    app,
    world,
  }) => {
    await world.call('PATCH', '/v1/agents/ceo', { toolTier: 'workspace' });
    await world.call('POST', '/v1/agents/ceo/chat', { content: 'make-page for the shop' });
    await expect
      .poll(async () => (await world.call<{ busy: boolean }>('GET', '/v1/agents/ceo/story')).busy)
      .toBe(false);

    await app.getByRole('button', { name: 'The Map' }).click();
    const map = app.getByRole('dialog', { name: 'The Map' });
    await expect(map).toBeVisible();
    // Groups first: the departments, and the files the CEO made.
    const files = map.getByRole('button', { name: /^CEO’s files, \d+ things$/ });
    await expect(files).toBeVisible();
    await expect(map.getByRole('button', { name: /^Executive Office, / })).toBeVisible();

    // Inside a group: its things. Picking one says in words what it is connected to.
    await files.click();
    await expect(map.getByRole('navigation', { name: 'Where you are on the map' })).toContainText(
      'CEO’s files',
    );
    await map.getByRole('button', { name: 'index.html, File' }).click();
    const card = map.getByRole('complementary', { name: 'About what you picked' });
    await expect(card.getByRole('heading', { name: 'index.html' })).toBeVisible();
    await expect(card).toContainText('Uses');
    await expect(card.getByRole('button', { name: 'style.css' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'app.js' })).toBeVisible();
    await expect(card).toContainText('Made or changed by');
    // What was only worked out from the text is marked as a guess.
    await expect(card.locator('dd', { hasText: 'Fresh coffee' })).toContainText('a guess');
    // The file's own parts are drawn once it is picked.
    await expect(map.getByRole('button', { name: 'Fresh coffee, Part of a file' })).toBeVisible();

    // From the card to a neighbour, and on to the person who made it (in another group).
    await card.getByRole('button', { name: 'style.css' }).click();
    await expect(card.getByRole('heading', { name: 'style.css' })).toBeVisible();
    await expect(card).toContainText('Used by');
    await card.getByRole('button', { name: 'CEO', exact: true }).click();
    await expect(card.getByRole('heading', { name: 'CEO' })).toBeVisible();
    await expect(map.getByRole('navigation', { name: 'Where you are on the map' })).toContainText(
      'Executive Office',
    );
    await expect(card.getByRole('button', { name: /^Watch CEO work$/ })).toBeVisible();

    // Search by name; a kind can be hidden.
    await map.getByRole('searchbox', { name: 'Search the map' }).fill('style');
    await map
      .getByRole('list', { name: 'Search results' })
      .getByRole('button', { name: /style\.css/ })
      .click();
    await expect(card.getByRole('heading', { name: 'style.css' })).toBeVisible();
    await map.getByRole('button', { name: 'Everything' }).click();
    await map
      .getByRole('group', { name: 'What to show' })
      .getByRole('button', { name: 'File', exact: true })
      .click();
    await expect(map.getByRole('button', { name: /^CEO’s files, / })).toHaveCount(0);
  });

  test('says so when there is nothing on it yet but the company itself', async ({ app }) => {
    await app.getByRole('button', { name: 'The Map' }).click();
    const map = app.getByRole('dialog', { name: 'The Map' });
    await expect(map.getByRole('button', { name: /^Executive Office, / })).toBeVisible();
    await expect(
      map.getByText('Pick a group to go inside it, or search for something by name.'),
    ).toBeVisible();
    await map.getByRole('searchbox', { name: 'Search the map' }).fill('zebra');
    await expect(map.getByText('Nothing on the map is called that.')).toBeVisible();
  });
});
