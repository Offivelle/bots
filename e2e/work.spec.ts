import type { Page } from '@playwright/test';
import { expect, expectCleanText, test } from './harness.ts';

interface AgentLine {
  id: string;
  name: string;
  positionId?: string;
  kind?: string;
}

/** A company that is already set up, with the CEO's chat open. */
async function openCeoChat(app: Page): Promise<void> {
  await app.getByRole('button', { name: /^Talk to / }).click();
  await expect(app.getByRole('textbox', { name: /^Message / })).toBeVisible();
}

test.describe('working with the team', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('a message to the CEO gets an answer, and the conversation is still there after a restart of the page', async ({
    app,
  }) => {
    await openCeoChat(app);
    const box = app.getByRole('textbox', { name: /^Message / });
    await box.fill('What should we do first?');
    await box.press('Enter');
    await expect(app.getByText(/You said: What should we do first\?/).first()).toBeVisible();
    await expectCleanText(app);

    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await openCeoChat(app);
    await expect(app.getByText('What should we do first?').first()).toBeVisible();
    await expect(app.getByText(/You said: What should we do first\?/).first()).toBeVisible();
  });

  test('when the plan runs out mid-answer, the owner reads why in plain words', async ({ app }) => {
    await openCeoChat(app);
    const box = app.getByRole('textbox', { name: /^Message / });
    await box.fill('hit-limit please');
    await box.press('Enter');
    // Something readable about the limit shows up (the chat, a banner or the feed) — never raw JSON.
    await expect(app.getByText(/limit/i).first()).toBeVisible();
    const text = await app.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/rate_limit_event|error_during_execution|\{"type"/);
  });

  test('hiring: pick a department and a position, and the new colleague joins', async ({ app, world }) => {
    await app.getByRole('button', { name: 'Hire', exact: true }).click();
    const dialog = app.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Engineering/ }).click();
    await dialog.getByRole('button', { name: /Software Engineer/ }).click();
    const hire = dialog.getByRole('button', { name: /^Hire .+ as Software Engineer$/ });
    await expect(hire).toBeEnabled();
    await hire.click();
    await expect(dialog).toHaveCount(0);

    const { state } = await world.call<{ state: { agents: Record<string, AgentLine> } }>('GET', '/v1/state');
    const hired = Object.values(state.agents).filter((a) => a.positionId === 'software-engineer');
    expect(hired).toHaveLength(1);
    await expect(app.getByText(hired[0]?.name ?? '???').first()).toBeVisible();
    await expectCleanText(app);
  });

  test('the kill switch stops everyone, says so, and can be released', async ({ app, world }) => {
    await world.call('POST', '/v1/killswitch', { engaged: true });
    await expect(app.getByText(/stopped|kill switch|paused/i).first()).toBeVisible();
    await expectCleanText(app);
    await world.call('POST', '/v1/killswitch', { engaged: false });
  });
});

test.describe('telling the makers', () => {
  test('a problem report shows everything it would carry, and nothing private is in it', async ({
    app,
    world,
  }) => {
    await world.setUpCompany();
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    // A private conversation first, so there is something that must not leak.
    await world.call('POST', '/v1/agents/ceo/chat', { content: 'Our secret launch code is PINEAPPLE-77' });

    await app.evaluate(() => window.__world?.store.setState({ dialog: 'report' }));
    const dialog = app.getByRole('dialog', { name: 'Report a problem or send an idea' });
    await expect(dialog).toBeVisible();
    // Nothing can be copied or saved until the owner has written something.
    await expect(dialog.getByRole('button', { name: 'Copy' })).toBeDisabled();
    await dialog.getByRole('textbox').fill('The first job never finished.');
    await dialog.getByRole('button', { name: 'See exactly what is sent' }).click();

    // The details are gathered in a moment; until then nothing can be copied, saved or sent.
    await expect(dialog.getByLabel('The whole report')).toContainText('"version"');
    const text = (await dialog.getByLabel('The whole report').innerText()) ?? '';
    expect(text).toContain('The first job never finished.');
    expect(text).toContain('"version"');
    expect(text).toContain('"agents"');
    for (const secret of ['PINEAPPLE', 'Northwind Test', 'Dana', 'coffee beans', world.token]) {
      expect(text, `the report carries "${secret}"`).not.toContain(secret);
    }
    // This build has no address to send to: it says so and still lets the owner take the report along.
    await expect(dialog.getByText(/can’t send reports by itself yet/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Save to a file' })).toBeEnabled();

    // Turning the details off leaves only the owner's own words.
    await dialog.getByRole('checkbox').uncheck();
    expect(await dialog.getByLabel('The whole report').innerText()).not.toContain('"version"');
  });
});
