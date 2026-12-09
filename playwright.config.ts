import { defineConfig } from '@playwright/test';

/**
 * End-to-end checks (`pnpm e2e`): each test starts its own throwaway world (see e2e/harness.ts)
 * and drives the real app in Chrome. Unit tests stay with vitest (`pnpm test`).
 */
/** The Windows test machine in CI. */
const SLOW = process.platform === 'win32' && !!process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  // On Windows: builds the small program that stands in for `claude` and `codex` (see e2e/launcher.ts).
  globalSetup: './e2e/launcher.ts',
  // Each world is a daemon plus a 3D page: a few at a time keeps a laptop responsive.
  workers: process.env.CI ? 2 : 3,
  fullyParallel: true,
  // (The Windows test machine is several times slower than the others.)
  timeout: SLOW ? 240_000 : 90_000,
  expect: { timeout: SLOW ? 40_000 : 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  outputDir: 'e2e/.results',
  use: {
    // The project's own Chromium build isn't installed everywhere; installed Chrome is.
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    // The lightest drawing: these tests are about what the app does, not how the office looks.
    storageState: {
      cookies: [],
      origins: [],
    },
    launchOptions: {
      args: process.env.E2E_SOFTWARE
        ? // Draws without the graphics card on any computer, as the Ubuntu and Windows test
          // machines do: the way to see on a Mac what they see.
          ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        : process.platform === 'darwin'
          ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
          : ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
