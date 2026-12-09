import { expect, SOFTWARE_DRAWING, test } from './harness.ts';

test.describe('the Chat view', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('is the whole company as a messenger: talk in the middle, the agent’s Screen beside it, no 3D', async ({
    app,
    world,
    problems,
  }) => {
    // The page an agent wrote runs in its own frame; what it does there is not the app's problem.
    problems.allow(/sandboxed|Blocked a frame|SecurityError/);
    await world.call('PATCH', '/v1/agents/ceo', { toolTier: 'workspace' });
    await app.getByRole('button', { name: 'Chat view', exact: true }).click();
    const view = app.locator('.chat-view');
    await expect(view).toBeVisible();
    // The office is not drawn at all (that is what makes this view light).
    await expect(app.locator('canvas')).toHaveCount(0);
    await expect(app.locator('.loader')).toHaveCount(0);

    // The team on the left; the CEO's conversation is open.
    const team = view.getByRole('navigation', { name: 'Your team' });
    await expect(team.getByRole('button')).toHaveCount(1);
    const talk = view.getByRole('region', { name: /^Conversation with / });
    const box = talk.getByRole('textbox', { name: /^Message / });
    await box.fill('make-page for the shop');
    await box.press('Enter');
    await expect(talk.getByText(/^You said: make-page for the shop/)).toBeVisible();

    // Beside it, the same agent's Screen: the steps in plain words and the page itself.
    const screen = view.getByRole('region', { name: /’s screen$/ });
    await expect(screen.getByText('Writing index.html')).toBeVisible();
    await expect(screen.getByText('Files changed: 3 new')).toBeVisible();
    await expect(screen.frameLocator('iframe').locator('#h')).toHaveText('Fresh coffee');
    // The card with its second chat does not open on top of the conversation.
    await expect(app.getByRole('complementary', { name: / details$/ })).toHaveCount(0);

    // The view is remembered, and opens straight away next time.
    await app.reload();
    await expect(app.locator('.chat-view')).toBeVisible();
    await expect(app.locator('canvas')).toHaveCount(0);
    await expect(
      app.getByRole('region', { name: /^Conversation with / }).getByText(/^You said: make-page/),
    ).toBeVisible();

    // And back to the office with the same button.
    await app.getByRole('button', { name: 'Office view' }).click();
    await expect(app.locator('.chat-view')).toHaveCount(0);
    await app.waitForFunction(() => window.__office || document.querySelector('.no-webgl'), null, {
      timeout: 30_000,
    });
  });

  test('shows who has something new while you talk to someone else', async ({ app, world }) => {
    const sam = await world.call<{ id: string }>('POST', '/v1/agents', {
      name: 'Sam',
      departmentId: 'engineering',
      positionId: 'software-engineer',
    });
    await app.getByRole('button', { name: 'Chat view', exact: true }).click();
    const team = app.getByRole('navigation', { name: 'Your team' });
    await expect(team.getByRole('button')).toHaveCount(2);
    // The CEO comes first; Sam's conversation opens when picked.
    await expect(team.getByRole('button').first()).toHaveAttribute('aria-current', 'true');
    await team.getByRole('button', { name: /^Sam/ }).click();
    await expect(app.getByRole('region', { name: 'Conversation with Sam' })).toBeVisible();
    await expect(app.getByRole('region', { name: 'Sam’s screen' }).getByText(/No steps yet/)).toBeVisible();

    // The CEO answers something meanwhile: its row says so, until it is looked at.
    await world.call('POST', '/v1/agents/ceo/chat', { content: 'hello there' });
    const ceo = team.getByRole('button').first();
    await expect(ceo.getByText('1 new')).toBeVisible();
    await expect(ceo).toContainText('You said: hello there');
    await ceo.click();
    await expect(ceo.getByText('1 new')).toHaveCount(0);
    await expect(
      app.getByRole('region', { name: /^Conversation with / }).getByText('You said: hello there'),
    ).toBeVisible();
    // "Details" opens the agent's settings, not a second chat.
    await app.getByRole('button', { name: 'Details' }).click();
    const card = app.getByRole('complementary', { name: / details$/ });
    await expect(card).toBeVisible();
    await expect(card.locator('.chat:visible')).toHaveCount(0);
    void sam;
  });

  test('a reply shows as it is being written, then gives way to the finished one', async ({ app }) => {
    await app.getByRole('button', { name: /^Talk to / }).click();
    const box = app.getByRole('textbox', { name: /^Message / });
    await box.fill('write-slowly please');
    await box.press('Enter');
    const writing = app.locator('.bubble.writing');
    // Any part of it will do: on a slow machine the page may be looked at only once while the
    // words arrive, and how they are joined is the daemon's own test (Writing).
    await expect(writing).toContainText('Thinking');
    // The "is thinking…" dots make way for the words.
    await expect(app.locator('.bubble.typing')).toHaveCount(0);
    await expect(app.locator('.bubble.agent', { hasText: 'Here is the finished answer.' })).toBeVisible();
    await expect(writing).toHaveCount(0);
  });
});

test.describe('a computer without a graphics card', () => {
  // Only where the test browser really draws without one (see SOFTWARE_DRAWING in the harness).
  test.skip(!SOFTWARE_DRAWING, 'this browser has a graphics card');

  test('opens in the Chat view by itself; the office can still be opened, small and light', async ({
    page,
    world,
    problems,
  }) => {
    void problems;
    await world.setUpCompany();
    // A first visit: nothing chosen yet (the other tests ask for the office, as an owner would).
    await page.addInitScript(`try {
      if (!sessionStorage.getItem('first-visit')) {
        localStorage.removeItem('mw-settings');
        sessionStorage.setItem('first-visit', '1');
      }
    } catch {}`);
    await page.goto(world.link);
    await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', null, {
      timeout: 60_000,
    });
    await expect(page.locator('.chat-view')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);

    // The office view does not start drawing by itself here: it says why and offers both ways.
    await page.getByRole('button', { name: 'Office view' }).click();
    await expect(page.getByText('The 3D office would be slow on this computer')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    // The owner asks for the office anyway: it is drawn with the lightest setting and a small
    // picture (softer than the page), and it does draw.
    await page.getByRole('button', { name: 'Show the office anyway' }).click();
    await page.waitForFunction(() => !!window.__office, null, { timeout: 60_000 });
    expect(await page.evaluate(() => window.__office?.quality())).toBe('low');
    const [width, height] = (await page.evaluate(() => window.__office?.canvas())) as [number, number];
    expect(width * height).toBeLessThanOrEqual(350_000);
    const before = await page.evaluate(() => window.__office?.frames() ?? 0);
    await expect
      .poll(() => page.evaluate(() => window.__office?.frames() ?? 0), { timeout: 30_000 })
      .toBeGreaterThan(before);
    // And the page still answers while it draws.
    await page.getByRole('button', { name: 'Chat view', exact: true }).click();
    await expect(page.locator('.chat-view')).toBeVisible();
  });
});
