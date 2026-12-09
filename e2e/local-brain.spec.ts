import { test as base, expect } from '@playwright/test';
import { startFakeOllama, startWorld, type World } from './harness.ts';

/** The free local AI's setup step, with a stand-in for the Ollama app. */
async function openLocalStep(page: import('@playwright/test').Page, world: World): Promise<void> {
  await page.goto(world.link);
  await page.getByRole('dialog').getByRole('button', { name: 'Continue' }).click({ timeout: 60_000 });
  await page.locator('.brain-card', { hasText: 'Free, on this computer' }).click();
  await expect(page.getByRole('dialog', { name: /Connect/ })).toBeVisible();
}

base.describe('the free local AI says truthfully what it still needs', () => {
  base(
    'a model that can use tools, but no helper yet: not ready, and one button adds it',
    async ({ page }) => {
      const ollama = await startFakeOllama([{ name: 'gpt-oss:20b', tools: true }]);
      const world = await startWorld({
        codex: { installed: false },
        env: { OFFIVELLE_OLLAMA_URL: ollama.url },
      });
      try {
        await openLocalStep(page, world);
        await expect(page.getByText('gpt-oss:20b is downloaded.')).toBeVisible();
        await expect(page.getByRole('button', { name: /Add the helper/ })).toBeVisible();
        // Not ready: the owner can't go on believing it works.
        await expect(page.getByRole('dialog').getByRole('button', { name: 'Continue' })).toBeDisabled();
      } finally {
        await world.stop();
        await ollama.close();
      }
    },
  );

  base('model and helper both there: ready', async ({ page }) => {
    const ollama = await startFakeOllama([{ name: 'gpt-oss:20b', tools: true }]);
    const world = await startWorld({ env: { OFFIVELLE_OLLAMA_URL: ollama.url } });
    try {
      await openLocalStep(page, world);
      await expect(page.getByText('gpt-oss:20b is ready on this computer.')).toBeVisible();
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Continue' })).toBeEnabled();
    } finally {
      await world.stop();
      await ollama.close();
    }
  });

  base('only a model that cannot use tools: it is not offered as ready', async ({ page }) => {
    const ollama = await startFakeOllama([{ name: 'tiny-chat:1b', tools: false }]);
    const world = await startWorld({ env: { OFFIVELLE_OLLAMA_URL: ollama.url } });
    try {
      await openLocalStep(page, world);
      await expect(page.getByText(/is ready on this computer/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Download it/ })).toBeVisible();
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Continue' })).toBeDisabled();
    } finally {
      await world.stop();
      await ollama.close();
    }
  });
});
