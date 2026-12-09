import { expect, test } from './harness.ts';

test.describe('an agent’s Screen', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('tells what the agent did in plain words and shows the page it made, as it is', async ({
    app,
    world,
    problems,
  }) => {
    // The page an agent wrote runs in its own frame; what it does there is not the app's problem.
    problems.allow(/sandboxed|Blocked a frame|SecurityError/);
    // The agent may write files in its own folder (the ability that makes Undo matter).
    await world.call('PATCH', '/v1/agents/ceo', { toolTier: 'workspace' });
    await app.getByRole('button', { name: /^Talk to / }).click();
    const box = app.getByRole('textbox', { name: /^Message / });
    await box.fill('make-page for the shop');
    await box.press('Enter');
    await app.getByRole('button', { name: /^Watch .+ work$/ }).click();
    const screen = app.getByRole('dialog', { name: /’s screen$/ });
    await expect(screen).toBeVisible();

    // Steps a person can follow: what was asked, then what was done, by the files' own names.
    await expect(screen.getByText('You asked: make-page for the shop')).toBeVisible();
    await expect(screen.getByText('Writing index.html')).toBeVisible();
    await expect(screen.getByText('Writing style.css')).toBeVisible();
    // No tool names or paths until the owner asks for them.
    await expect(screen.getByText('Write · site/index.html')).toHaveCount(0);
    await screen.getByRole('button', { name: 'Show the real thing' }).click();
    await expect(screen.getByText('Write · site/index.html')).toBeVisible();

    // Each technical line opens to the real thing, with a caption saying what each part is.
    await screen.getByRole('button', { name: 'Write · site/style.css' }).click();
    await expect(screen.getByText('What it wrote to style.css')).toBeVisible();
    await expect(screen.locator('.step-detail pre').first()).toHaveText('h1 { color: rgb(120, 60, 20); }');
    await screen.getByRole('button', { name: 'Write · site/style.css' }).click();
    await screen.getByRole('button', { name: 'Bash · ls site' }).click();
    await expect(screen.getByText('The command it ran')).toBeVisible();
    await expect(screen.getByText('What the computer answered')).toBeVisible();
    await expect(screen.locator('.step-detail pre').last()).toContainText('index.html');
    // A step that failed says why, and a secret typed into a command is never shown.
    await screen.getByRole('button', { name: /^Bash · open-browser/ }).click();
    await expect(screen.getByText('Why it didn’t work')).toBeVisible();
    await expect(screen.getByText('open-browser: command not found')).toBeVisible();
    await expect(screen.getByText(/abcdefgh12345678/)).toHaveCount(0);

    // Its own plan for the job, ticked as far as it got; nothing is "in progress" after it stopped.
    const plan = screen.locator('.screen-plan');
    await expect(plan.getByText('2 of 3 done')).toBeVisible();
    await expect(plan.locator('.plan-item.done')).toHaveText([
      '✓Write the pagedone',
      '✓Make it look warmdone',
    ]);
    await expect(plan.locator('.plan-item.todo')).toContainText('Check that it opens');
    await expect(plan.locator('.plan-item.doing')).toHaveCount(0);
    // The plan is not told as a tool step.
    await expect(screen.getByText(/TodoWrite|Planning the steps/)).toHaveCount(0);

    // The result: the page itself (not its style file, though that was written later), with its
    // own styles and scripts working.
    const frame = screen.frameLocator('iframe');
    const headline = frame.locator('#h');
    await expect(headline).toHaveText('Fresh coffee');
    await expect(headline).toHaveCSS('color', 'rgb(120, 60, 20)');
    await expect(headline).toHaveAttribute('data-ran', 'yes');
    // …and cut off from the app around it: it can't read the app's page or its cookies.
    await expect(headline).toHaveAttribute('data-parent', 'blocked');
    expect(await headline.getAttribute('data-cookie')).not.toContain('mw_');

    // Another file can be picked.
    await screen.getByRole('button', { name: 'style.css', exact: true }).click();
    await expect(screen.locator('.screen-text')).toContainText('rgb(120, 60, 20)');

    // "Explain simply": the agent says what it did in everyday words. It is a question about
    // the job, so the steps stay as they are.
    await screen.getByRole('button', { name: 'Explain simply' }).click();
    const plain = screen.getByRole('region', { name: 'In plain words' });
    await expect(plain).toContainText('I made a small page for the shop with a headline.');
    await expect(screen.getByText('You asked: make-page for the shop')).toBeVisible();
    await expect(screen.getByText(/You asked: Explain/)).toHaveCount(0);
    await expect(screen.getByRole('button', { name: 'Explain again' })).toBeVisible();

    // The receipt: which files the job made, and one button to put everything back.
    const receipt = screen.locator('.step', { hasText: 'Files changed: 3 new' });
    await expect(receipt.locator('.receipt li')).toHaveText([/app\.js/, /index\.html/, /style\.css/]);
    await receipt.getByRole('button', { name: 'Undo these changes' }).click();
    // It throws work away, so it asks first; "No" changes nothing.
    await receipt.getByRole('button', { name: 'No', exact: true }).click();
    await expect(screen.locator('.screen-text')).toContainText('rgb(120, 60, 20)');
    await receipt.getByRole('button', { name: 'Undo these changes' }).click();
    await receipt.getByRole('button', { name: 'Yes, undo' }).click();
    await expect(receipt.getByText('Undone: the files are as they were before.')).toBeVisible();
    await expect(screen.getByText('You undid that: 3 removed')).toBeVisible();
    // The page is gone from the agent's folder and from the result pane…
    await expect(screen.getByText(/Nothing to show yet/)).toBeVisible();
    expect((await world.call<{ base: string }>('GET', '/v1/agents/ceo/preview')).base).toBeTruthy();
    // …and the undo can be undone: the page is back, as it was.
    const undo = screen.locator('.step', { hasText: 'You undid that' });
    await undo.getByRole('button', { name: 'Bring the changes back' }).click();
    await undo.getByRole('button', { name: 'Yes, bring them back' }).click();
    await expect(screen.locator('.screen-text')).toContainText('rgb(120, 60, 20)');
    await screen.getByRole('button', { name: 'index.html', exact: true }).click();
    await expect(frame.locator('#h')).toHaveText('Fresh coffee');
    await expect(frame.locator('#h')).toHaveCSS('color', 'rgb(120, 60, 20)');
  });

  test('says so when there is nothing to show yet', async ({ app }) => {
    await app.getByRole('button', { name: /^Talk to / }).click();
    await app.getByRole('button', { name: /^Watch .+ work$/ }).click();
    const screen = app.getByRole('dialog', { name: /’s screen$/ });
    await expect(screen.getByText(/No steps yet/)).toBeVisible();
    await expect(screen.getByText(/Nothing to show yet/)).toBeVisible();
    await expect(screen.getByText('Nothing in progress right now')).toBeVisible();
  });
});

test('glass panels are blurred at every graphics setting (the built app once lost it below High)', async ({
  page,
  world,
  problems,
}) => {
  void problems;
  await world.setUpCompany();
  for (const quality of ['low', 'medium', 'high']) {
    await page.addInitScript((q) => {
      try {
        localStorage.setItem('mw-quality', q);
      } catch {
        // a frame without storage
      }
    }, quality);
    await page.goto(world.link);
    await page.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await page.evaluate(() => window.__world?.store.setState({ dialog: 'tasks' }));
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // The blur is the one the owner's glass setting asks for, not "none" and not a leftover default.
    const wanted = await page.evaluate(() =>
      Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--glass-blur')),
    );
    expect(wanted, `the glass setting at ${quality}`).toBeGreaterThan(0);
    await expect
      .poll(() => dialog.evaluate((el) => getComputedStyle(el).backdropFilter), {
        message: `blur at ${quality}`,
      })
      .toContain(`blur(${wanted}px)`);
  }
});

test('in the 3D office, the monitor on an agent’s desk shows what it made', async ({ app, world }) => {
  await world.setUpCompany();
  const sam = await world.call<{ id: string }>('POST', '/v1/agents', {
    name: 'Sam',
    departmentId: 'engineering',
    positionId: 'software-engineer',
    toolTier: 'workspace',
  });
  await app.reload();
  await app.waitForFunction(() => window.__office || document.querySelector('.no-webgl'), null, {
    timeout: 30_000,
  });
  // Without 3D there are no monitors to look at (the Screen and the Chat view show the same thing).
  test.skip(await app.evaluate(() => !window.__office), 'this browser cannot draw the office');
  // Nothing made yet: the monitor is dark.
  expect(await app.evaluate(() => window.__office?.screens())).toEqual([]);
  await world.call('POST', `/v1/agents/${sam.id}/chat`, { content: 'make-page for the shop' });
  await expect
    .poll(() => app.evaluate(() => window.__office?.screens()), { timeout: 20_000 })
    .toEqual([sam.id]);
});
