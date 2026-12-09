import { zip } from '../apps/daemon/src/importer/zip-for-tests.ts';
import { expect, test } from './harness.ts';

/** A ChatGPT export as it arrives by email, made for this test (one conversation, with what the person told ChatGPT). */
const node = (id: string, parent: string | null, role: string, content: object) => ({
  id,
  parent,
  children: [],
  message: { author: { role }, content, create_time: 1_790_000_000 },
});
const EXPORT = zip({
  'conversations.json': JSON.stringify([
    {
      title: 'Bakery prices',
      create_time: 1_790_000_000,
      update_time: 1_790_000_050,
      current_node: 'c',
      mapping: {
        a: node('a', null, 'system', {
          content_type: 'user_editable_context',
          user_profile: 'I run a bakery in Porto.',
          user_instructions: 'Short answers.',
        }),
        b: node('b', 'a', 'user', { content_type: 'text', parts: ['What should sourdough cost?'] }),
        c: node('c', 'b', 'assistant', { content_type: 'text', parts: ['About €4.50.'] }),
      },
    },
  ]),
  'user.json': '{"email":"dana@example.com"}',
});

test('a ChatGPT export is shown piece by piece; what you told it comes over, a conversation only if you tick it', async ({
  app,
  world,
}) => {
  await world.setUpCompany();
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  await app.evaluate(() => window.__world?.store.setState({ dialog: 'import' }));
  const panel = app.getByRole('dialog', { name: 'Bring what your other AI knows' });
  await expect(panel.getByText(/From ChatGPT: Settings → Data controls → Export data/)).toBeVisible();
  await panel.locator('input[type=file]').setInputFiles({
    name: 'chatgpt-export.zip',
    mimeType: 'application/zip',
    buffer: EXPORT,
  });

  const about = panel.getByRole('checkbox', { name: /What you told ChatGPT about yourself/ });
  await expect(about).toBeChecked();
  await expect(panel.getByRole('checkbox', { name: /How you asked ChatGPT to answer/ })).toBeChecked();
  await expect(panel.getByText('Whole conversations')).toBeVisible();
  const chat = panel.getByRole('checkbox', { name: /Bakery prices \(2026-09-21\)/ });
  await expect(chat).not.toBeChecked();
  await expect(
    panel.getByText('A whole conversation. Tick only the ones your team should know.'),
  ).toBeVisible();
  await expect(panel.getByText('dana@example.com')).toHaveCount(0);

  await chat.check();
  await panel.getByRole('button', { name: 'Bring over 3 things' }).click();
  await expect(panel.getByRole('heading', { name: 'Brought over from ChatGPT' })).toBeVisible();
  await expect(panel.getByText('Your company brief now includes what it knew about you.')).toBeVisible();
  await expect(panel.getByText('1 note saved in your company memory.')).toBeVisible();
});
