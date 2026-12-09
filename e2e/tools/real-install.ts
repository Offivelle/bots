/**
 * The app's own installers, for real: Claude Code through Anthropic's official installer and
 * Codex from its pinned release, exactly as the setup screen runs them, then each tool is asked
 * for its version and its list of options. Nothing is signed in and no AI is used.
 *
 *   CI=1 pnpm exec tsx e2e/tools/real-install.ts            (on a throwaway test machine)
 *   pnpm exec tsx e2e/tools/real-install.ts --this-computer (really install here)
 *
 * Codex goes into a throwaway folder. Anthropic's installer puts Claude Code in the person's own
 * home folder (~/.local/bin), which is why this refuses to run on a computer someone uses unless
 * told to with --this-computer.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function main() {
  if (!process.env.CI && !process.argv.includes('--this-computer')) {
    console.error(
      'This installs Claude Code into your own home folder. On a test machine set CI=1; to really do it here, add --this-computer.',
    );
    process.exit(2);
  }
  // A world of its own, set before anything of the app is loaded.
  const root = mkdtempSync(join(tmpdir(), 'mw-install-'));
  process.env.OFFIVELLE_HOME = join(root, 'world');
  process.env.OFFIVELLE_VAULT = join(root, 'vault');
  const { Setup } = await import('../../apps/daemon/src/setup.ts');
  const { claudeCompat, codexCompat } = await import('../../apps/daemon/src/compat.ts');

  const setup = new Setup();
  let failed = false;
  const run = async (name: string, start: () => { id: string }) => {
    const t0 = Date.now();
    const { id } = start();
    for (;;) {
      const job = setup.get(id);
      if (!job) throw new Error(`${name}: the job disappeared`);
      if (job.status !== 'running') {
        const took = `${((Date.now() - t0) / 1000).toFixed(0)} s`;
        if (job.status === 'done') console.log(`✓ ${name}: installed in ${took}`);
        else {
          failed = true;
          console.log(`✗ ${name}: failed after ${took}: ${job.error ?? ''}`);
        }
        for (const line of job.lines.slice(-12)) console.log(`    ${line}`);
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  await run('Claude Code', () => setup.installClaude());
  await run('Codex', () => setup.installCodex());

  // Found and answering, the way the app itself looks for them.
  for (const [name, check] of [
    ['Claude Code', claudeCompat],
    ['Codex', codexCompat],
  ] as const) {
    const c = await check();
    if (c.state === 'ok')
      console.log(`✓ ${name} ${c.version} answers, and lists every option the app passes`);
    else {
      failed = true;
      console.log(
        c.state === 'broken'
          ? `✗ ${name} ${c.version} no longer lists ${c.missing.join(', ')}`
          : `✗ ${name} was installed but the app cannot find it or it does not answer`,
      );
    }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
