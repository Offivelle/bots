import { readFileSync } from 'node:fs';
import { expect, test } from './harness.ts';

/** A small team as another app (OpenMausBot) saves one, written for this test. */
const PACKAGE = JSON.stringify({
  format: 'openmaus.package',
  version: 2,
  package: {
    id: 'help-desk',
    release: '1.0.0',
    name: 'Help desk',
    tagline: 'Answers customers within the hour.',
    summary: 'Two people who answer customer mail.',
    category: 'Support',
    author: { name: 'Riverbank Studio' },
    license: 'MIT',
    outcomes: ['Every mail answered'],
    setupMinutes: 5,
    requirements: { apps: [], capabilities: [] },
    team: { name: 'Help desk', brief: 'Be kind and exact.', leader: 'lead' },
    agents: [
      {
        key: 'lead',
        name: 'Rosa',
        title: 'Support lead',
        soul: 'Keep answers short and kind.',
        appearance: { color: 'purple' },
      },
      {
        key: 'helper',
        name: 'Tom',
        title: 'Support agent',
        soul: 'Answer what you know.',
        appearance: { color: 'cyan' },
      },
    ],
    routines: [
      {
        key: 'morning',
        name: 'Morning inbox',
        agent: 'helper',
        prompt: 'Sort the new mail.',
        runOn: 'maus',
        schedule: { type: 'daily', time: '09:00' },
        durationMinutes: 30,
        enabledAfterInstall: true,
      },
    ],
  },
});

test.describe('a whole team in one file', () => {
  test.beforeEach(async ({ world }) => {
    await world.setUpCompany();
  });

  test('a team made for another app is checked, can be read in full, and installs as a department with its people', async ({
    app,
    world,
  }) => {
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await app.evaluate(() => window.__world?.store.setState({ dialog: 'library' }));
    const library = app.getByRole('dialog');
    await library.locator('.lib-team-file input[type=file]').setInputFiles({
      name: 'help-desk-1.0.0.openmaus.json',
      mimeType: 'application/json',
      buffer: Buffer.from(PACKAGE),
    });

    // The plan first: what it does, where it came from, what was not brought over.
    await expect(library.getByText('Opens the Help desk department (a new room)')).toBeVisible();
    await expect(library.getByText(/Hires Rosa — Support lead, Help desk/)).toBeVisible();
    await expect(library.getByText(/this team came from a file \(an OpenMausBot package\)/)).toBeVisible();
    await expect(
      library.getByText(/Not brought over from the file: 1 routine: written into a note, not started/),
    ).toBeVisible();
    // The words each person will follow can be read in full before saying yes.
    await library.getByText('Rosa: standing instructions').click();
    await expect(library.locator('.lib-read pre').first()).toContainText('You lead this team');
    await expect(library.locator('.lib-read pre').first()).toContainText('Keep answers short and kind.');

    await library.getByRole('button', { name: 'Install', exact: true }).click();
    await expect
      .poll(async () => {
        const { state } = await world.call<{
          state: {
            departments: Record<string, { name: string }>;
            agents: Record<string, { name: string; role: string }>;
          };
        }>('GET', '/v1/state');
        return {
          dept: Object.values(state.departments).some((d) => d.name === 'Help desk'),
          people: Object.values(state.agents)
            .filter((a) => ['Rosa', 'Tom'].includes(a.name))
            .map((a) => `${a.name}: ${a.role}`)
            .sort(),
        };
      })
      .toEqual({ dept: true, people: ['Rosa: Support lead', 'Tom: Support agent'] });
    // The routine did not start by itself: nothing repeats that the owner did not set up.
    const { state } = await world.call<{ state: { automations?: Record<string, unknown> } }>(
      'GET',
      '/v1/state',
    );
    expect(Object.keys(state.automations ?? {})).toEqual([]);
  });

  test('a team is exported as one file without anything private, and that file opens here again', async ({
    app,
    world,
  }) => {
    await world.call('POST', '/v1/agents', {
      name: 'Sam',
      departmentId: 'engineering',
      positionId: 'software-engineer',
      instructions: 'Write tests first.',
    });
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await app.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = app.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'Your data' }).click();
    await settings.getByRole('combobox', { name: 'Which team' }).selectOption({ label: 'Engineering' });
    const [download] = await Promise.all([
      app.waitForEvent('download'),
      settings.getByRole('button', { name: 'Export', exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('engineering.offivelle-team.json');
    const text = readFileSync(await download.path(), 'utf8');
    await expect(settings.getByText('Saved as engineering.offivelle-team.json')).toBeVisible();
    expect(text).toContain('Write tests first.');
    // Nothing about the company itself, and no sign-in.
    expect(text).not.toContain('Northwind Test');
    expect(text).not.toContain(world.token);

    // The same file is accepted back (checked like any other).
    const plan = await world.call<{ steps: string[]; read?: Array<{ title: string }> }>(
      'POST',
      '/v1/library/inspect',
      {
        team: { name: 'engineering.offivelle-team.json', text },
      },
    );
    expect(plan.steps.join('\n')).toContain('Hires Sam — Software Engineer, Engineering');
    expect(plan.read?.map((r) => r.title)).toEqual(['Sam: standing instructions']);
  });
});
