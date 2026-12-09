import { THREAD_ROSTER } from '@offivelle/protocol';
import { Box3, type SkinnedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { buildCharacter, builtCharacters } from './characters.ts';

const JOINTS = [
  'hips',
  'torso',
  'head',
  'eyes',
  'armL',
  'armR',
  'foreL',
  'foreR',
  'legL',
  'legR',
  'shinL',
  'shinR',
];

describe('the Common Thread roster', () => {
  it('builds every character in the catalogue', () => {
    expect([...builtCharacters].sort()).toEqual(THREAD_ROSTER.map((s) => s.id).sort());
  });

  for (const { id, name } of THREAD_ROSTER) {
    it(`${name} fits the building, the seats and the performance budget`, () => {
      const model = buildCharacter(id);
      for (const joint of [...JOINTS, 'phone', 'cup'])
        expect(model.getObjectByName(joint), joint).toBeTruthy();
      const meshes = model.children.filter((c) => (c as SkinnedMesh).isSkinnedMesh) as SkinnedMesh[];
      const rig = model.userData.rig as { triangles: number; draws: number };
      // One skinned mesh per surface family; the whole character is a handful of draw calls.
      expect(meshes.length).toBe(rig.draws);
      expect(rig.draws).toBeLessThanOrEqual(9);
      expect(rig.triangles).toBeLessThan(36_000);
      const bounds = new Box3();
      for (const mesh of meshes) {
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) bounds.union(mesh.geometry.boundingBox);
      }
      // Hand props sit in the hands at rest; they are hidden unless in use, so ignore them for height.
      const height = bounds.max.y;
      expect(height).toBeGreaterThan(1.55);
      expect(height).toBeLessThan(2.0);
      // Through a 1.2 m door with room to spare, and feet on the floor.
      expect(bounds.max.x - bounds.min.x).toBeLessThan(0.95);
      expect(bounds.min.y).toBeGreaterThan(-0.02);
      expect(bounds.min.y).toBeLessThan(0.02);
    });
  }
});
