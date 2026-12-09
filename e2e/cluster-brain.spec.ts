import { test as base, expect } from '@playwright/test';
import { startFakeCluster, startWorld } from './harness.ts';

/**
 * Offivelle Cluster, the makers' local-AI app, as a fourth brain: found by itself on step 1,
 * a card beside ChatGPT, Claude and Ollama, and a one-click install when it isn't there.
 */
base.describe('Offivelle Cluster in the first-run setup', () => {
  base(
    'found running on step 1, and ready as a brain with the model on one of the Macs',
    async ({ page }) => {
      const cluster = await startFakeCluster([{ id: 'mlx-community/Qwen3-8B-4bit', mac: 'Studio' }]);
      const world = await startWorld({ env: cluster.env });
      try {
        await page.goto(world.link);
        const dialog = page.getByRole('dialog');
        const apps = dialog.getByRole('list', { name: 'Free local AI apps on this computer' });
        await expect(apps.getByRole('listitem').filter({ hasText: 'Offivelle Cluster' })).toContainText(
          'Found, running',
          { timeout: 60_000 },
        );
        await expect(apps.getByRole('listitem').filter({ hasText: 'Ollama' })).toContainText('Not installed');
        await dialog.getByRole('button', { name: 'Continue' }).click();
        const card = page.locator('.brain-card:has(strong:text-is("Offivelle Cluster"))');
        await expect(card).toContainText('Found on this computer');
        await card.click();
        await expect(page.getByText('mlx-community/Qwen3-8B-4bit is ready on Studio.')).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Continue' })).toBeEnabled();
      } finally {
        await world.stop();
        await cluster.close();
      }
    },
  );

  base(
    'not on this Mac: one click to install, and a plain answer while it is not online',
    async ({ page }) => {
      const world = await startWorld({
        env: {
          OFFIVELLE_CLUSTER_ANY: '1',
          // Where the installer will be: nothing there yet.
          OFFIVELLE_CLUSTER_INSTALL_URL: 'http://127.0.0.1:9/cluster/install.sh',
        },
      });
      try {
        await page.goto(world.link);
        const dialog = page.getByRole('dialog');
        const row = dialog
          .getByRole('list', { name: 'Free local AI apps on this computer' })
          .getByRole('listitem')
          .filter({ hasText: 'Offivelle Cluster' });
        await expect(row).toContainText('Not installed', { timeout: 60_000 });
        await expect(row.getByRole('button', { name: 'Install (free)' })).toBeVisible();
        await dialog.getByRole('button', { name: 'Continue' }).click();
        await page.locator('.brain-card:has(strong:text-is("Offivelle Cluster"))').click();
        await page.getByRole('button', { name: 'Install Offivelle Cluster (free)' }).click();
        await expect(
          page.getByText(/The installer could not be downloaded|can’t be downloaded yet/),
        ).toBeVisible({
          timeout: 30_000,
        });
        await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled();
      } finally {
        await world.stop();
      }
    },
  );
});
