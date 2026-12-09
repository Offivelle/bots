/**
 * Every item on the Library's shelf, checked for real: its files are fetched from where they
 * live today (npm, PyPI, GitHub…), compared with the pinned fingerprints, and looked up for known
 * security problems, exactly as when the owner opens it. With `install`, the tools, skills and
 * programs are also installed and asked whether they work (apps need a container program and
 * are only checked).
 *
 *   pnpm exec tsx e2e/tools/library-check.ts [install]
 *
 * Uses a throwaway world and the stand-in AIs; it does download from the internet.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startWorld } from '../harness.ts';

const install = process.argv.includes('install');
const world = await startWorld();
interface Plan {
  planId: string;
  trust: string;
  pinned: string;
  bytes: number;
  warnings: string[];
  manifest: {
    id: string;
    kind: string;
    name: string;
    version: string;
    options?: Array<{ key: string; label: string; type: string; required?: boolean; default?: unknown }>;
  };
}
const bad: string[] = [];
try {
  await world.setUpCompany();
  const { catalog } = await world.call<{ catalog: Array<{ manifest: Plan['manifest']; trust: string }> }>(
    'GET',
    '/v1/library',
  );
  console.log(`${catalog.length} items on the shelf`);
  for (const { manifest: m } of catalog) {
    const t0 = Date.now();
    const line = (text: string) =>
      console.log(
        `${m.kind.padEnd(8)} ${m.id.padEnd(34)} ${text} (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
      );
    let plan: Plan;
    try {
      plan = await world.call<Plan>('POST', '/v1/library/inspect', { catalogId: m.id });
    } catch (err) {
      bad.push(`${m.id}: ${(err as Error).message}`);
      line(`FAILED the check: ${(err as Error).message.slice(0, 200)}`);
      continue;
    }
    const worth = plan.warnings.filter((w) => /security problems|malware|came out|Not checked/i.test(w));
    if (worth.length) for (const w of worth) console.log(`         ! ${w.slice(0, 220)}`);
    if (!install || m.kind === 'app' || m.kind === 'template' || m.kind === 'pack') {
      line(`checked · ${plan.trust}`);
      continue;
    }
    // What the owner would fill in: a folder of its own for each folder asked for, a made-up
    // name where one is asked. A key only the owner has can't be made up: those are only checked.
    const wanted = plan.manifest.options ?? [];
    const key = wanted.find((o) => o.required && o.type === 'secret');
    const address = wanted.find(
      (o) => o.required && /address|url|database/i.test(o.label) && o.type === 'string',
    );
    if (key || address) {
      line(`checked · needs your own ${(key ?? address)?.label} (not installed here)`);
      continue;
    }
    const options: Record<string, string> = {};
    for (const o of wanted) {
      if (o.default !== undefined) continue;
      if (o.type === 'folder') {
        const dir = join(world.home, '..', 'folders', `${m.id}-${o.key}`);
        mkdirSync(dir, { recursive: true });
        if (/repositor/i.test(o.label)) execFileSync('git', ['init', '-q', dir]);
        options[o.key] = dir;
      } else if (o.type === 'string' && o.required) options[o.key] = 'Test Person test@example.com';
    }
    try {
      await world.call('POST', '/v1/library/install', {
        planId: plan.planId,
        settings: { agents: ['ceo'], options },
      });
      const health = await world.call<{ ok: boolean; detail?: string }>(
        'GET',
        `/v1/library/${encodeURIComponent(m.id)}/health`,
      );
      if (!health.ok) bad.push(`${m.id}: installed but not working: ${health.detail}`);
      line(
        health.ok
          ? `installed and working · ${health.detail ?? ''}`
          : `INSTALLED BUT NOT WORKING: ${health.detail}`,
      );
    } catch (err) {
      bad.push(`${m.id}: ${(err as Error).message}`);
      line(`FAILED to install: ${(err as Error).message.slice(0, 300)}`);
    }
  }
  console.log(bad.length ? `\n${bad.length} PROBLEMS:\n- ${bad.join('\n- ')}` : '\nall good');
} finally {
  await world.stop();
}
