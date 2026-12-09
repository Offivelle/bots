import { expect, test } from './harness.ts';

test('connecting email or a calendar walks through making an app password, for the service the address belongs to', async ({
  app,
  world,
}) => {
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await app.evaluate(() => window.__world?.store.setState({ dialog: 'apps' }));
  const apps = app.getByRole('dialog');
  await apps.getByPlaceholder(/Search apps/).fill('email');
  await apps
    .getByRole('button', { name: /^Email/ })
    .first()
    .click();
  const guide = apps.getByRole('region', { name: 'How to get an app password' });
  await expect(guide).toHaveCount(0); // no address yet: nothing to guess

  await apps.getByLabel('Email address').fill('sara@gmail.com');
  await expect(guide).toContainText('Your normal password is never typed here');
  await expect(guide.getByRole('listitem')).toHaveCount(4);
  await expect(guide).toContainText('Google shows 16 letters');
  await expect(guide.getByRole('link', { name: 'Open Google’s app passwords page' })).toHaveAttribute(
    'href',
    'https://myaccount.google.com/apppasswords',
  );
  // A normal password typed by mistake is pointed out; the 16 letters (with their spaces) are not.
  const password = apps.getByLabel('App password (not your normal password)');
  await password.fill('MyDog2019!');
  await expect(apps.getByText(/A Google app password is 16 letters/)).toBeVisible();
  await password.fill('abcd efgh ijkl mnop');
  await expect(apps.getByText(/A Google app password is 16 letters/)).toHaveCount(0);

  await apps.getByLabel('Email address').fill('sara@icloud.com');
  await expect(guide).toContainText('In “Sign-In and Security”, choose “App-Specific Passwords”.');
  await apps.getByLabel('Email address').fill('sara@fastmail.com');
  await expect(guide).toContainText('“Manage app passwords and access”, then “New app password”');
  // Outlook has no app passwords any more: said plainly, and no steps that would lead nowhere.
  await apps.getByLabel('Email address').fill('sara@outlook.com');
  await expect(apps.getByText(/no longer allow app passwords/)).toBeVisible();
  await expect(guide).toHaveCount(0);

  await apps.getByRole('button', { name: 'Back', exact: true }).click();
  await apps.getByPlaceholder(/Search apps/).fill('calendar');
  await apps
    .getByRole('button', { name: /^Calendar/ })
    .first()
    .click();
  await expect(guide).toContainText('Choose “Generate an app-specific password”');
  await apps.getByRole('combobox').selectOption('fastmail');
  await expect(guide).toContainText('leave the access on “Mail, Contacts & Calendars”');
});
