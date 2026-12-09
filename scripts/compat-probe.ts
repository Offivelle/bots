/**
 * Do the newest Claude Code and Codex still accept everything Offivelle Bots says to them?
 *
 *   pnpm compat            checks the `claude` and `codex` found on this computer
 *
 * Both tools update themselves, often several times a week. This asks each for its list of
 * options (`--help`: no AI is used, no sign-in is needed, it costs nothing) and compares it with
 * the options the app passes (apps/daemon/src/compat.ts, the same check the app shows its owner).
 * It ends with an error when an option is gone, so the weekly run in CI fails and says which.
 * A tool that is not installed is reported and skipped: that is not the tools' fault. (The weekly
 * run sets COMPAT_REQUIRE=1: there both were just installed, so a tool that does not answer is
 * itself the finding.)
 */
import { type Compat, claudeCompat, codexCompat, TESTED } from '../apps/daemon/src/compat.ts';

function report(name: string, tested: string, c: Compat): boolean {
  if (c.state === 'unknown') {
    const required = process.env.COMPAT_REQUIRE === '1';
    console.log(
      `${required ? '✗' : '·'} ${name}: not found on this computer, or it did not answer${required ? '' : ' (skipped)'}`,
    );
    return !required;
  }
  const newer = c.newer ? ` (newer than ${tested}, the version this release was tested with)` : '';
  if (c.state === 'ok') {
    console.log(`✓ ${name} ${c.version}${newer}: every option the app passes is still there`);
    return true;
  }
  console.log(`✗ ${name} ${c.version}${newer}: no longer lists ${c.missing.join(', ')}`);
  return false;
}

async function main() {
  const claude = report('Claude Code', TESTED.claude, await claudeCompat(['claude']));
  const codex = report('Codex', TESTED.codex, await codexCompat(['codex']));
  if (!claude || !codex) {
    console.log(
      '\nThe app would fail with this version. Change what the runner passes (apps/daemon/src/runner.ts) ' +
        'and the lists in apps/daemon/src/compat.ts, then release an update.',
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
