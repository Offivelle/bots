/**
 * One real turn of a bot on Offivelle Cluster, started the way the app starts it: the app's own
 * check finds Cluster and picks the model, the app's own code builds Codex's options, and Codex
 * runs in the app's own clean environment. No stand-in shows what this shows: Offivelle Bots 0.2.0
 * gave Cluster 1.5 seconds to answer, Cluster took 5 while a linked Mac was switched off, and the
 * app said "not running" while it ran (found on 9 December 2026 with this test).
 *
 *   pnpm exec tsx e2e/tools/real-cluster.ts ["a question for the bot"]
 *
 * Needs a Mac with an Apple chip on which Offivelle Cluster runs and has a model. It uses no plan
 * and no account. Nothing of the real app is touched: a throwaway world, an empty folder to work
 * in and a Codex home of its own.
 *
 * Run it before a release with one linked Mac switched off: that is the slow case. Cluster is
 * asked after a quiet 20 seconds, because its first answer after a pause is the slow one.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Cluster asks its other Macs again after a pause, so only then is its answer the slow one. */
const QUIET_MS = 20_000;
/** A small model on a busy Mac can need a minute before its first word. */
const TURN_MS = 240_000;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const oneLine = (text: string, most = 400) => text.replace(/\s+/g, ' ').trim().slice(0, most);

async function main() {
  const prompt = process.argv[2] ?? 'This is a connection test. Reply with exactly one word: ready';
  // A world of its own, set before anything of the app is loaded.
  const root = mkdtempSync(join(tmpdir(), 'mw-cluster-'));
  process.env.OFFIVELLE_HOME = join(root, 'world');
  process.env.OFFIVELLE_VAULT = join(root, 'vault');
  const { clusterInfo, clusterUrl, localTrouble, pickClusterModel } = await import(
    '../../apps/daemon/src/cluster.ts'
  );
  const { codexArgs } = await import('../../apps/daemon/src/runner.ts');
  const { codexBin } = await import('../../apps/daemon/src/system.ts');
  const { cleanClaudeEnv } = await import('../../packages/runtime/src/index.ts');

  // Which of the owner's Macs Cluster reaches right now, asked with plenty of time.
  let macs: Array<{ reachable?: boolean }>;
  try {
    const res = await fetch(`${clusterUrl()}/api/cluster`, { signal: AbortSignal.timeout(30_000) });
    macs = ((await res.json()) as { nodes?: Array<{ reachable?: boolean }> }).nodes ?? [];
  } catch {
    console.log(`✗ Nothing answers at ${clusterUrl()}: start Offivelle Cluster first.`);
    process.exit(2);
  }
  const off = macs.filter((m) => m.reachable === false).length;
  console.log(
    off > 0
      ? `· Cluster knows ${macs.length} Macs, ${off} of them switched off or out of reach: the slow case.`
      : `· Cluster reaches all of its ${macs.length} Macs. For the slow case, switch a linked Mac off and run this again.`,
  );

  console.log(`· Waiting ${QUIET_MS / 1000} quiet seconds, so that Cluster's next answer is its slow one…`);
  await new Promise((r) => setTimeout(r, QUIET_MS));

  // The check the app makes before every turn of a bot on Cluster (runner.ts).
  const asked = Date.now();
  const info = await clusterInfo(true);
  const took = Date.now() - asked;
  const model = pickClusterModel(info);
  console.log(
    `${info.running ? '✓' : '✗'} The app's own check: ${info.running ? 'running' : 'NOT running'}, ` +
      `answered in ${seconds(took)} (models: ${info.models.length}, Macs that answer: ${info.macs?.length ?? 0}). ` +
      'Offivelle Bots 0.2.0 gave up after 1.5 s.',
  );
  if (!info.running) process.exit(1);
  if (!model) {
    console.log('✗ Offivelle Cluster has no model a bot can think with: add one first.');
    process.exit(2);
  }

  // One turn, as the runner starts it: a bot that may only talk, thinking with Cluster's model.
  const cwd = join(root, 'turn');
  const codexHome = join(root, 'codex-home');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(codexHome, { recursive: true });
  const bot = {
    id: 'cluster-test',
    name: 'Cluster test',
    provider: 'ollama',
    engine: 'cluster',
    toolTier: 'talk',
    model: 'default',
    effort: 'default',
  } as never;
  const persona = '# Who you are\nYou are answering a connection test. Reply with exactly one word: ready';
  const args = ['exec', ...codexArgs(bot, { persona, local: { model, engine: 'cluster' } }), '-'];
  console.log(`· One turn with ${model}…`);

  const started = Date.now();
  const child = spawn(codexBin(), args, {
    cwd,
    env: { ...cleanClaudeEnv(), CODEX_HOME: codexHome },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  let stderr = '';
  let answer = '';
  let failure = '';
  const timer = setTimeout(() => {
    failure ||= `no answer within ${TURN_MS / 1000} seconds`;
    child.kill('SIGKILL');
  }, TURN_MS);
  child.stdout.on('data', (d: Buffer) => {
    buffer += d.toString('utf8');
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line.startsWith('{')) continue;
      try {
        const ev = JSON.parse(line) as {
          type?: string;
          message?: string;
          item?: { type?: string; text?: string };
          error?: { message?: string };
        };
        if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') answer = ev.item.text ?? '';
        if (ev.type === 'error') failure ||= ev.message ?? '';
        if (ev.type === 'turn.failed') failure = ev.error?.message ?? failure;
      } catch {
        // not one of Codex's event lines
      }
    }
  });
  child.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-1500);
  });
  child.stdin.on('error', () => undefined);
  child.stdin.end(prompt);
  const code = await new Promise<number | null>((resolve) => {
    child.on('error', (err) => {
      failure ||= `Codex did not start: ${err.message}`;
      resolve(null);
    });
    child.on('close', resolve);
  });
  clearTimeout(timer);

  const after = seconds(Date.now() - started);
  if (answer && !failure) {
    console.log(`✓ The bot answered after ${after}: ${oneLine(answer)}`);
    process.exit(0);
  }
  console.log(`✗ No answer after ${after} (Codex ended with ${code}).`);
  if (failure) {
    console.log(`    what went wrong: ${oneLine(failure)}`);
    // The sentence the owner would read in the app for this failure.
    console.log(
      `    in the app's words: ${localTrouble(failure, 'cluster', model) ?? '(the text above, as it is)'}`,
    );
  } else console.log(`    Codex's last lines: ${oneLine(stderr.slice(-600), 600)}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
