/**
 * The newest daemon and screens on a COPY of an older world's record (for example the owner's own,
 * made months ago): does it open, does every screen show without an error?
 *
 *   pnpm exec tsx e2e/tools/real-world.ts <world.db copy> <outDir>
 *
 * Only the copy is used, in a throwaway folder, with the stand-in AIs. Before the daemon starts,
 * "stop everything" is switched on in the copy, so no automation or agent of that world can run.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { EventLog } from '../../apps/daemon/src/event-log.ts';
import { startWorld } from '../harness.ts';

const [from, out = 'e2e/.results/real-world'] = process.argv.slice(2);
if (!from) throw new Error('give the copy of a world.db');
mkdirSync(out, { recursive: true });

const DIALOGS = [
  'tasks',
  'approvals',
  'apps',
  'automations',
  'library',
  'vault',
  'brief',
  'report',
  'activity',
  'map',
  'import',
];

const world = await startWorld({
  prepare: (home) => {
    copyFileSync(from, join(home, 'world.db'));
    const log = new EventLog(join(home, 'world.db'));
    log.append({ source: 'daemon', kind: 'killswitch', agentId: 'world', data: { engaged: true } });
    log.close();
  },
});
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems: string[] = [];
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console: ${m.text().slice(0, 300)}`);
});
page.on('pageerror', (e) => problems.push(`page error: ${e.message.slice(0, 300)}`));
page.on('response', (r) => {
  if (r.status() >= 500) problems.push(`${r.status()} ${new URL(r.url()).pathname}`);
});
try {
  const { state } = await world.call<{ state: Record<string, unknown> }>('GET', '/v1/state');
  const count = (k: string) => Object.keys((state[k] as object) ?? {}).length;
  console.log(
    'state:',
    JSON.stringify({
      company: (state.company as { name?: string } | undefined)?.name ? 'named' : 'unnamed',
      agents: count('agents'),
      departments: count('departments'),
      tasks: count('tasks'),
      approvals: count('approvals'),
      connections: count('connections'),
      installed: count('installed'),
      automations: count('automations'),
      killswitch: state.killswitch,
    }),
  );
  await page.goto(world.link);
  await page.waitForFunction(() => window.__world?.store.getState().connection === 'live', undefined, {
    timeout: 60_000,
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/office.png` });
  const boundary = () => page.getByText(/Something went wrong here|This part could not be shown/).count();
  if (await boundary()) problems.push('an error screen is showing in the office');
  for (const dialog of DIALOGS) {
    await page.evaluate((d) => window.__world?.store.setState({ dialog: d as never }), dialog);
    await page.waitForTimeout(900);
    if (await boundary()) problems.push(`an error screen is showing in “${dialog}”`);
    const text = await page
      .getByRole('dialog')
      .first()
      .innerText()
      .catch(() => '');
    if (/\bundefined\b|\bNaN\b|\[object Object\]/.test(text)) problems.push(`odd text in “${dialog}”`);
    await page.screenshot({ path: `${out}/${dialog}.png` });
    await page.evaluate(() => window.__world?.store.setState({ dialog: null as never }));
  }
  // The chat view and one agent's card.
  await page.evaluate(() => window.__world?.store.getState());
  for (const path of ['/v1/backups', '/v1/map', '/v1/audit', '/v1/library', '/v1/connectors', '/v1/setup']) {
    await world.call('GET', path).catch((e: Error) => problems.push(`${path}: ${e.message.slice(0, 200)}`));
  }
  const daemon = world.log();
  for (const line of daemon.split('\n'))
    if (/error|unhandled|exception|TypeError|Cannot read/i.test(line) && !/0 errors/.test(line))
      problems.push(`daemon: ${line.slice(0, 300)}`);
  console.log(
    problems.length
      ? `PROBLEMS (${problems.length}):\n- ${[...new Set(problems)].join('\n- ')}`
      : 'no problems',
  );
  console.log('pictures in', out);
} finally {
  await browser.close();
  await world.stop();
}
