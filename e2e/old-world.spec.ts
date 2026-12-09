import { join } from 'node:path';
import { EventLog } from '../apps/daemon/src/event-log.ts';
import { expect, SOFTWARE_DRAWING, test } from './harness.ts';

/** What a world that has been used for months can hold, and a fresh test world never does. */

test.describe('a world with a 3D object whose file is gone', () => {
  // The record says the object is ready; its file was lost (a restore, a move to another computer).
  test.use({
    worldOptions: {
      prepare: (home) => {
        const log = new EventLog(join(home, 'world.db'));
        log.append({
          source: 'daemon',
          kind: 'world.changed',
          agentId: 'world',
          data: {
            change: {
              op: 'prop.upsert',
              prop: {
                id: 'prop-lost',
                name: 'Coffee machine',
                source: 'described',
                roomId: 'breakroom',
                x: 0,
                z: 0,
                rot: 0,
                height: 1,
                status: 'ready',
                createdAt: 1,
              },
            },
          },
        });
        log.close();
      },
    },
  });

  test('the office is still drawn: the one object is left out', async ({ app, world, problems }) => {
    // The missing file itself is expected here; what must not happen is the office going away.
    problems.allow(/model\.glb|404/);
    await world.setUpCompany();
    await app.reload();
    await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
    await expect
      .poll(() => app.evaluate(() => Object.keys(window.__world?.store.getState().world.madeProps ?? {})))
      .toEqual(['prop-lost']);
    // (Without a graphics card the office is not drawn until asked for: nothing to look at there.)
    if (!SOFTWARE_DRAWING) await expect(app.locator('canvas').first()).toBeVisible();
    // Give the missing file time to fail, then look again.
    await app.waitForTimeout(2500);
    await expect(app.getByText('The 3D office couldn’t be drawn')).toHaveCount(0);
    if (!SOFTWARE_DRAWING) {
      await expect(app.locator('canvas').first()).toBeVisible();
      await expect(app.locator('.room-label').first()).toBeVisible();
    }
  });
});

test('a company with many departments: the left column stays in order, nothing covers anything', async ({
  app,
  world,
}) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await world.setUpCompany();
  for (const name of ['Legal', 'HR & People', 'Research 2', 'Product', 'Engineering 2', 'Finance'])
    await world.call('POST', '/v1/departments', { name });
  await app.reload();
  await app.waitForFunction(() => window.__world?.store.getState().connection === 'live');
  const box = async (selector: string) => {
    const b = await app.locator(selector).first().boundingBox();
    if (!b) throw new Error(`${selector} is not on the page`);
    return b;
  };
  await expect(app.getByRole('complementary', { name: 'Getting started' })).toBeVisible();
  const rail = await box('.left .rail');
  const map = await box('.left .minimap');
  const started = await box('.left .getting-started');
  expect(rail.y + rail.height).toBeLessThanOrEqual(map.y + 1);
  expect(map.y + map.height).toBeLessThanOrEqual(started.y + 1);
  expect(started.y + started.height).toBeLessThanOrEqual(900);
  // A small team shows what everyone is doing, also "ready". (The name labels belong to the
  // drawn office: without a graphics card it is not drawn until asked for.)
  if (!SOFTWARE_DRAWING) await expect(app.locator('.agent-label .doing').first()).toBeVisible();
  // In a big team only those at work keep that line, so they stand out.
  for (let i = 0; i < 13; i++)
    await world.call('POST', '/v1/agents', {
      name: `Helper ${i}`,
      departmentId: 'engineering',
      positionId: 'software-engineer',
    });
  if (!SOFTWARE_DRAWING) {
    // (Its label is there; whether it shows this moment depends on where the camera looks.)
    await expect(app.locator('.agent-label .name', { hasText: 'Helper 12' })).toHaveCount(1);
    await expect(app.locator('.agent-label .doing')).toHaveCount(0);
  }
  // The long list scrolls inside its own box, and its last entry can still be reached.
  await app.getByRole('button', { name: 'Library', exact: true }).last().scrollIntoViewIfNeeded();
  await expect(app.locator('.left .rail .room', { hasText: 'Finance' })).toBeVisible();
});
