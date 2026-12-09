import type { Page } from '@playwright/test';
import { expect, expectCleanText, test } from './harness.ts';

/** The first-run steps up to "A first job", with the given AI. */
async function setUp(app: Page, brain: 'Claude' | 'ChatGPT'): Promise<void> {
  const step = (name: string | RegExp) => app.getByRole('dialog', { name });
  const next = () => app.getByRole('dialog').getByRole('button', { name: 'Continue' });

  // 1. The device check finishes by itself and offers to go on.
  await expect(step(/Welcome to Offivelle Bots/)).toBeVisible();
  await next().click({ timeout: 60_000 });

  // 2. Choose the AI the team thinks with.
  await expect(step('Choose your AI')).toBeVisible();
  // (By the card's own name: on a small computer the free card's note names the other two as well.)
  await app.locator(`.brain-card:has(strong:text-is("${brain}"))`).click();

  // 3. Connected: the stand-in is signed in, so the step says so and lets the owner continue.
  await expect(step(`Connect ${brain}`)).toBeVisible();
  await expect(app.getByText(/Signed in to Claude|Connected to your ChatGPT plan/)).toBeVisible();
  await expectCleanText(app);
  await next().click();

  // 4 and 5. Apps and hands can wait.
  await expect(step('Your apps')).toBeVisible();
  await next().click();
  await expect(step("Your team's hands")).toBeVisible();
  await next().click();

  // 6. About you: Continue stays off until the two things every agent needs are there.
  await expect(step('About you')).toBeVisible();
  await expect(next()).toBeDisabled();
  await app.getByLabel('Your first name').fill('Dana');
  await app.getByLabel('What does your business do?').fill('We roast and sell coffee beans online.');
  await expect(next()).toBeEnabled();
  await next().click();

  // 7. Your CEO: a name, a look and a way of working (the look is already one of the people).
  await expect(step('Your CEO')).toBeVisible();
  await app.getByLabel('Name your CEO').fill('Mia');
  await app.getByRole('dialog').locator('.styles .style').last().click();
  await next().click();
  await expect(step('A first job')).toBeVisible();
}

test.describe('first run', () => {
  for (const brain of ['Claude', 'ChatGPT'] as const) {
    test(`${brain}: from the welcome screen to a finished first job`, async ({ app, world }) => {
      await setUp(app, brain);
      await expectCleanText(app);

      // A job that needs no web research: one click starts it.
      await app.getByRole('button', { name: /Plan my week/ }).click();

      // The CEO gets to work and the job ends as done, with something to read.
      await expect
        .poll(
          async () => {
            const { state } = await world.call<{ state: { tasks: Record<string, { status: string }> } }>(
              'GET',
              '/v1/state',
            );
            return Object.values(state.tasks).map((t) => t.status);
          },
          { timeout: 45_000, message: `the first job never finished.\n${world.log().slice(-1500)}` },
        )
        .toContain('done');
      await expectCleanText(app);
    });
  }

  test('the owner’s answers reach the company brief', async ({ app, world }) => {
    await setUp(app, 'Claude');
    const brief = await world.call<unknown>('GET', '/v1/company/brief');
    expect(JSON.stringify(brief)).toContain('coffee beans');
    expect(JSON.stringify(brief)).toContain('Dana');
    // The CEO step: the name and the way of working are the CEO's now.
    const { state } = await world.call<{
      state: { agents: Record<string, { name: string; style?: string }> };
    }>('GET', '/v1/state');
    expect(state.agents.ceo?.name).toBe('Mia');
    expect(state.agents.ceo?.style).toBeTruthy();
  });

  test('every step has a way back, and the step bar opens earlier steps', async ({ app }) => {
    const step = (name: string | RegExp) => app.getByRole('dialog', { name });
    await expect(step(/Welcome to Offivelle Bots/)).toBeVisible();
    await app.getByRole('dialog').getByRole('button', { name: 'Continue' }).click({ timeout: 60_000 });
    await expect(step('Choose your AI')).toBeVisible();
    await app.getByRole('dialog').getByRole('button', { name: 'Back' }).click();
    await expect(step(/Welcome to Offivelle Bots/)).toBeVisible();
    // Later steps can't be jumped to; earlier ones can.
    const bar = app.getByRole('list', { name: 'Setup steps' });
    await expect(bar.getByRole('button', { name: 'First job' })).toBeDisabled();
    await app.getByRole('dialog').getByRole('button', { name: 'Continue' }).click({ timeout: 60_000 });
    await bar.getByRole('button', { name: 'Your computer' }).click();
    await expect(step(/Welcome to Offivelle Bots/)).toBeVisible();
  });

  test('"Finish later" pauses setup at its step; "Continue setup" brings you back there', async ({ app }) => {
    await expect(app.getByRole('dialog', { name: /Welcome to Offivelle Bots/ })).toBeVisible();
    await app.getByRole('dialog').getByRole('button', { name: 'Continue' }).click({ timeout: 60_000 });
    await expect(app.getByRole('dialog', { name: 'Choose your AI' })).toBeVisible();
    await app.getByRole('button', { name: 'Finish later' }).click();
    await expect(app.getByRole('dialog')).toHaveCount(0);

    // The next start doesn't open setup again…
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await app.waitForTimeout(1500);
    await expect(app.getByRole('dialog')).toHaveCount(0);

    // …and Getting started has one clear button back to the same step.
    await app.getByRole('button', { name: 'Continue setup (step 2 of 8)' }).click();
    await expect(app.getByRole('dialog', { name: 'Choose your AI' })).toBeVisible();
  });

  test('closing setup by accident only puts it away until the next start', async ({ app }) => {
    await expect(app.getByRole('dialog', { name: /Welcome to Offivelle Bots/ })).toBeVisible();
    await app.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(app.getByRole('dialog')).toHaveCount(0);
    await app.reload();
    await expect(app.getByRole('dialog', { name: /Welcome to Offivelle Bots/ })).toBeVisible();
  });

  test('the first job can be skipped: the company is set up and the CEO is ready to talk', async ({
    app,
    world,
  }) => {
    await setUp(app, 'Claude');
    await app.getByRole('button', { name: 'Skip for now' }).click();
    await expect(app.getByRole('dialog')).toHaveCount(0);
    const { state } = await world.call<{ state: { company: { onboarded?: boolean } } }>('GET', '/v1/state');
    expect(state.company.onboarded).toBe(true);
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await app.waitForTimeout(1500);
    await expect(app.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('a tool that changed under the app', () => {
  test.use({ worldOptions: { claude: { version: '9.9.0', reject: '--restricted' } } });

  test('the connect step says so before any job fails, and offers to report it', async ({ app }) => {
    await app.getByRole('dialog').getByRole('button', { name: 'Continue' }).click({ timeout: 60_000 });
    await app.locator('.brain-card:has(strong:text-is("Claude"))').click();
    const warning = app.getByRole('alert').filter({ hasText: 'Claude Code 9.9.0 has changed' });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('--restricted');
    await warning.getByRole('button', { name: 'Report this' }).click();
    await expect(app.getByRole('dialog', { name: 'Report a problem or send an idea' })).toBeVisible();
    // The report carries which option is gone, so the makers can fix it without asking back.
    await app.getByRole('dialog').getByRole('textbox').fill('Claude stopped working after an update.');
    await app.getByRole('button', { name: 'See exactly what is sent' }).click();
    await expect(app.getByLabel('The whole report')).toContainText('--restricted');
  });
});
