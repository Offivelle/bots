/** Isolated visual/integration review. Never reads or changes the owner's company or credentials. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js';

const dir = mkdtempSync(join(tmpdir(), 'mw-collections-review-'));
process.env.OFFIVELLE_HOME = dir;
process.env.OFFIVELLE_DAEMON_PORT = '17420';
process.env.OFFIVELLE_WEB_PORT = '17421';
const { buildServer } = await import('../apps/daemon/src/server.ts');
const { EventLog } = await import('../apps/daemon/src/event-log.ts');
const { Hub } = await import('../apps/daemon/src/hub.ts');
const { AgentRunner } = await import('../apps/daemon/src/runner.ts');
const { createAgent, seedCompany } = await import('../apps/daemon/src/company.ts');
const { THREAD_ROSTER } = await import('../packages/protocol/src/index.ts');
const out = join(import.meta.dirname, '../docs/shots/common-thread');
mkdirSync(out, { recursive: true });
const log = new EventLog(join(dir, 'world.db'));
const hub = new Hub();
seedCompany(log, hub);
log.append({
  source: 'user',
  kind: 'world.changed',
  agentId: 'system',
  data: { change: { op: 'company.update', company: { onboarded: true } } },
});
// One person per department, so every room and annex has someone to dress.
const staff = THREAD_ROSTER.filter((s) => s.departmentId !== 'executive').map(
  (s, i) =>
    createAgent(log, hub, {
      name: `${s.name} Test`,
      departmentId: s.departmentId as string,
      role: 'Specialist',
      provider: 'claude',
      appearance: `Business_${i % 2 ? 'Male' : 'Female'}_0${(i % 4) + 1}`,
    }).id,
);
const tokens = { admin: 'collections-test-owner-token', ingest: 'collections-test-ingest-token' };
const runner = new AgentRunner(
  log,
  hub,
  [],
  [process.execPath, join(import.meta.dirname, '../apps/daemon/test/fake-claude.mjs')],
);
const app = await buildServer(log, hub, tokens, runner);
await app.listen({ port: 17420, host: '127.0.0.1' });
const vite = await createServer({
  root: join(import.meta.dirname, '../apps/web'),
  configFile: join(import.meta.dirname, '../apps/web/vite.config.ts'),
  server: { host: '127.0.0.1', port: 17421 },
});
await vite.listen();
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const only = process.argv.slice(2);
/** Draw calls and triangles per frame across every pass (shadows and effects included), averaged. */
const measure = (page: Page) =>
  page.evaluate(async () => {
    const info = (window as unknown as { __r3f: { gl: import('three').WebGLRenderer } }).__r3f.gl.info;
    info.autoReset = false;
    info.reset();
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
    const result = {
      drawCalls: Math.round(info.render.calls / 10),
      triangles: Math.round(info.render.triangles / 10),
    };
    info.autoReset = true;
    return result;
  });
const shoot = async (page: Page, name: string, element?: string) => {
  if (only.length && !only.some((o) => name.includes(o))) return;
  const target = element ? page.locator(element) : page;
  await target.screenshot({ path: join(out, `${name}.png`) });
};
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`);
  });
  await context.request.get(`http://127.0.0.1:17421/v1/auth/exchange?token=${tokens.admin}`);
  await page.goto('http://127.0.0.1:17421/?tod=11');
  await page
    .waitForFunction(() => window.__world?.store.getState().world.agents.ceo)
    .catch(async (e) => {
      console.log('browser errors', errors);
      console.log(await page.locator('body').innerText());
      throw e;
    });
  // The same company, all realistic, for comparison.
  await page.waitForTimeout(4000);
  const realistic = await measure(page);
  await page.evaluate(() =>
    window.__world?.store.setState({ selectedAgentId: 'ceo', dialog: 'collections' }),
  );
  await page.getByRole('dialog', { name: 'Collections' }).waitFor();
  await page.waitForTimeout(3000);
  await shoot(page, '01-purl');
  await page.getByRole('button', { name: 'Get free set', exact: true }).click();
  await page.getByRole('button', { name: 'Equip set', exact: true }).click();
  await page.waitForFunction(
    () => window.__world?.store.getState().world.agents.ceo.appearance === 'CommonThread_Purl',
  );
  for (const pose of ['Walk', 'Type', 'Sit', 'Wave', 'Phone', 'Coffee']) {
    await page.getByRole('button', { name: pose, exact: true }).click();
    await page.waitForTimeout(700);
    await shoot(page, `pose-${pose.toLowerCase()}`, '.thread-stage');
  }
  // Every roster character, standing and typing.
  const roster = page.getByRole('group', { name: 'Characters' });
  for (const s of THREAD_ROSTER) {
    await roster.getByRole('button', { name: s.name, exact: true }).click();
    await page.getByRole('button', { name: 'Relax', exact: true }).click();
    await page.waitForTimeout(900);
    await shoot(page, `roster-${s.name.toLowerCase()}`, '.thread-stage');
    await page.getByRole('button', { name: 'Type', exact: true }).click();
    await page.waitForTimeout(900);
    await shoot(page, `roster-${s.name.toLowerCase()}-type`, '.thread-stage');
  }
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await page.waitForTimeout(2000);
  await shoot(page, '02-studio');
  await page.getByLabel('Office treatment', { exact: true }).selectOption('thread-walls');
  await page.getByRole('button', { name: 'Apply to CEO Office', exact: true }).click();
  await page.waitForTimeout(600);
  await shoot(page, '03-walls');
  const hasOriginalFloor = await page.evaluate(() => {
    const preview = (window as unknown as { __collectionPreview: { scene: import('three').Scene } })
      .__collectionPreview;
    let textured = false;
    preview.scene.getObjectByName('floor__ceo')?.traverse((o) => {
      const mesh = o as import('three').Mesh;
      if (
        mesh.isMesh &&
        !Array.isArray(mesh.material) &&
        (mesh.material as import('three').MeshStandardMaterial).map
      )
        textured = true;
    });
    return textured;
  });
  if (!hasOriginalFloor) throw new Error('Walls-only preview lost the original textured floor');
  await page.getByLabel('Office treatment', { exact: true }).selectOption('realistic');
  await page.getByRole('button', { name: 'Apply to CEO Office', exact: true }).click();
  await page.waitForTimeout(600);
  await shoot(page, '04-realistic');
  const originalWallRestored = await page.evaluate(() => {
    const preview = (window as unknown as { __collectionPreview: { scene: import('three').Scene } })
      .__collectionPreview;
    let restored = false;
    preview.scene.getObjectByName('walls__ceo')?.traverse((o) => {
      const mesh = o as import('three').Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material)) {
        const material = mesh.material as import('three').MeshStandardMaterial;
        if (material.map && material.color.getHexString() !== '9ba78e') restored = true;
      }
    });
    return restored;
  });
  if (!originalWallRestored) throw new Error('Realistic preview did not restore the original walls');
  await page.getByLabel('Office treatment', { exact: true }).selectOption('thread-studio');
  await page.getByRole('button', { name: 'Apply to CEO Office', exact: true }).click();
  // Every other room: complete and walls-only previews.
  const rooms = page.getByRole('group', { name: 'Rooms' });
  for (const name of [
    'Engineering',
    'Lab & Servers',
    'Research Library',
    'Meeting Room',
    'Marketing & Content',
    'Break Room',
    'Lobby & Front Desk',
    'Sales & Support',
  ]) {
    await rooms.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(1800);
    const slug = name.split(' ')[0]?.toLowerCase();
    await shoot(page, `room-${slug}`, '.thread-stage');
    const walls = await page
      .getByLabel('Office treatment', { exact: true })
      .locator('option')
      .evaluateAll(
        (o) => (o as HTMLOptionElement[]).find((x) => x.textContent?.includes('Walls only'))?.value,
      );
    if (!walls) throw new Error(`No walls-only treatment for ${name}`);
    await page.getByLabel('Office treatment', { exact: true }).selectOption(walls);
    await page.waitForTimeout(900);
    await shoot(page, `room-${slug}-walls`, '.thread-stage');
  }
  // Dress the whole company, then look at real rooms in the world.
  await page.getByRole('button', { name: 'Dress everyone', exact: true }).click();
  await page.waitForFunction(
    (ids) =>
      ids.every((id) =>
        window.__world?.store.getState().world.agents[id]?.appearance?.startsWith('CommonThread_'),
      ),
    staff,
  );
  await page.reload();
  await page.waitForFunction(
    () => window.__world?.store.getState().world.appearance.rooms.ceo === 'thread-studio',
  );
  if (log.state.agents.ceo?.appearance !== 'CommonThread_Purl') throw new Error('Skin lost after reload');
  for (const room of ['ceo', 'engineering', 'research', 'marketing', 'sales', 'lobby']) {
    await page.evaluate((id) => {
      const s = window.__world?.store;
      if (!s) throw new Error('Missing world');
      s.setState({ focusRoomId: id, cameraNonce: s.getState().cameraNonce + 1, dialog: null });
    }, room);
    await page.waitForTimeout(2600);
    await shoot(page, room === 'ceo' ? '05-equipped-office' : `world-${room}`);
  }
  await page.evaluate(() => {
    const s = window.__world?.store;
    if (!s) throw new Error('Missing world');
    s.setState({ focusRoomId: null, cameraNonce: s.getState().cameraNonce + 1 });
  });
  await page.waitForTimeout(2600);
  await shoot(page, 'world-overview');
  const themed = await measure(page);
  // Exercise the existing mover with the new body, using only this isolated page's actor.
  await page.evaluate(() => {
    const w = window.__world;
    if (!w) throw new Error('Missing world');
    const state = w.store.getState();
    const agent = state.world.agents.ceo;
    if (!agent) throw new Error('Missing CEO');
    w.store.setState({
      world: {
        ...state.world,
        agents: { ...state.world.agents, ceo: { ...agent, deskSlotId: 'review-stage' } },
      },
    });
    w.targets.set('ceo', {
      key: 'review-walk',
      slotId: 'review-stage',
      roomId: 'ceo',
      pos: { x: 35.6, z: 21 },
      facing: 180,
      pose: 'stand',
      trip: false,
    });
  });
  await page.waitForFunction(() => {
    const rt = window.__world?.runtimes.get('ceo');
    return (
      rt?.targetKey === 'review-walk' &&
      rt.arrivedAt !== null &&
      Math.abs(rt.pos.z - 21) < 0.01 &&
      Number.isFinite(rt.heading)
    );
  });
  // Undo for everyone brings each person's own realistic look back.
  await page.evaluate(() => window.__world?.store.setState({ dialog: 'collections' }));
  await page.getByRole('button', { name: 'All realistic', exact: true }).click();
  await page.waitForFunction(
    () => !window.__world?.store.getState().world.agents.ceo.appearance?.startsWith('CommonThread_'),
  );
  const restored = staff.every((id) => log.state.agents[id]?.appearance?.startsWith('Business_'));
  if (!restored) throw new Error('Realistic looks were not restored');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(700);
  const size = await page
    .locator('.thread-modal')
    .evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
  if (size.scroll > size.width + 1) throw new Error('Mobile horizontal overflow');
  await shoot(page, '06-mobile');
  const result = {
    errors,
    ownership: log.state.appearance.owned,
    equippedRoom: log.state.appearance.rooms.ceo,
    staff: staff.length,
    overviewPerFrame: { realistic, themed },
    mobile: size,
    reload: 'passed',
    movement: 'passed',
    restore: 'passed',
  };
  writeFileSync(join(out, 'review.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  if (errors.length) throw new Error('Browser errors');
} finally {
  await browser.close();
  await vite.close();
  runner.stopAll();
  await app.close();
  hub.close();
  log.close();
  rmSync(dir, { recursive: true, force: true });
}
