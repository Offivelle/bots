import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import { figure } from '../test/figure.ts';
import { JOINTS, lighten, rigCharacter } from './rig.ts';

async function read(glb: Uint8Array) {
  await MeshoptDecoder.ready;
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    .readBinary(glb);
}

describe('rigging a figure someone brought', () => {
  it('finds legs, arms and head, and adds Offivelle Bots’ skeleton with sound weights', async () => {
    const r = await rigCharacter(await figure(), { height: 1.75 });
    expect(r.notes).toEqual(['legs: measured', 'arms: measured']);
    // Legs part at 0.8 m of 1.75 m; the hips sit just above.
    expect(r.frame.hip).toBeGreaterThan(0.8);
    expect(r.frame.hip).toBeLessThan(0.95);
    expect(r.frame.hipWidth).toBeCloseTo(0.1, 1);
    expect(r.frame.thigh + r.frame.shin).toBeGreaterThan(0.7);
    const doc = await read(r.glb);
    const skin = doc.getRoot().listSkins()[0];
    expect(skin?.listJoints().map((j) => j.getName())).toEqual([...JOINTS]);
    const extras = doc.getRoot().listScenes()[0]?.getExtras() as
      | { myworld?: { frame?: unknown } }
      | undefined;
    expect(extras?.myworld?.frame).toBeTruthy();
    const prim = doc.getRoot().listMeshes()[0]?.listPrimitives()[0];
    const joints = prim?.getAttribute('JOINTS_0');
    const weights = prim?.getAttribute('WEIGHTS_0');
    const position = prim?.getAttribute('POSITION');
    expect(joints && weights && position).toBeTruthy();
    const j: number[] = [0, 0, 0, 0];
    const w: number[] = [0, 0, 0, 0];
    const p: number[] = [0, 0, 0];
    const head = JOINTS.indexOf('head');
    const shinL = JOINTS.indexOf('shinL');
    const shinR = JOINTS.indexOf('shinR');
    for (let i = 0; i < (position?.getCount() ?? 0); i++) {
      weights?.getElement(i, w);
      joints?.getElement(i, j);
      position?.getElement(i, p);
      const total = w.reduce((a, b) => a + b, 0);
      expect(total).toBeCloseTo(1, 2);
      // Points near the feet follow the shin on their own side; points on the head follow the head.
      const main = j[w.indexOf(Math.max(...w))] as number;
      // (Positions are stored compressed, on a -1…1 scale across the figure.)
      if ((p[1] as number) < -0.85) expect(main).toBe((p[0] as number) < 0 ? shinL : shinR);
      if ((p[1] as number) > 0.93) expect(main).toBe(head);
    }
  });

  it('copes with a long coat: the top of the legs is estimated, not taken from the hem', async () => {
    const r = await rigCharacter(await figure({ coat: true }), { height: 1.75 });
    expect(r.notes[0]).toContain('estimated');
    expect(r.frame.hip).toBeGreaterThan(0.75);
  });

  it('stands any size on the floor at the chosen height, and can turn it around', async () => {
    const big = await rigCharacter(await figure({ scale: 37 }), { height: 1.2, turn: true });
    const small = await rigCharacter(await figure(), { height: 1.2 });
    expect(big.height).toBe(1.2);
    // The same body at any scale and either way round measures the same.
    expect(big.frame.hip).toBeCloseTo(small.frame.hip, 2);
    expect(big.frame.shoulder).toBeCloseTo(small.frame.shoulder, 2);
    expect(big.frame.hip).toBeLessThan(0.7);
  });

  it('simplifies big objects for the browser', async () => {
    const big = await figure();
    const light = await lighten(big, 2_000);
    expect(light.triangles).toBeLessThanOrEqual(2_100);
    expect(light.glb.length).toBeLessThan(big.length);
  });
});
