import { Document, NodeIO } from '@gltf-transform/core';

/**
 * A simple test figure in metres (feet at 0, facing +z): legs, a torso, arms hanging apart from
 * it, and a head — each a dense tube of rings, like the surface of a real scanned or generated
 * model. `coat` wraps the upper legs in a skirt that closes the gap low down.
 */
export async function figure({ coat = false, scale = 1 } = {}): Promise<Uint8Array> {
  const positions: number[] = [];
  const indices: number[] = [];
  const tube = (cx: number, cz: number, rx: number, rz: number, y0: number, y1: number) => {
    const sides = 64;
    const rings = Math.max(2, Math.round((y1 - y0) / 0.01));
    const start = positions.length / 3;
    for (let r = 0; r <= rings; r++) {
      const y = y0 + ((y1 - y0) * r) / rings;
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        positions.push((cx + Math.cos(a) * rx) * scale, y * scale, (cz + Math.sin(a) * rz) * scale);
      }
    }
    for (let r = 0; r < rings; r++)
      for (let s = 0; s < sides; s++) {
        const a = start + r * sides + s;
        const b = start + r * sides + ((s + 1) % sides);
        indices.push(a, b, a + sides, b, b + sides, a + sides);
      }
  };
  tube(-0.1, 0, 0.07, 0.08, 0, 0.82); // left leg
  tube(0.1, 0, 0.07, 0.08, 0, 0.82); // right leg
  tube(0, 0, 0.19, 0.12, 0.8, 1.42); // torso
  tube(-0.29, 0, 0.045, 0.05, 0.78, 1.38); // left arm, apart from the torso
  tube(0.29, 0, 0.045, 0.05, 0.78, 1.38); // right arm
  tube(0, 0, 0.05, 0.05, 1.42, 1.5); // neck
  tube(0, 0.01, 0.11, 0.12, 1.5, 1.75); // head
  if (coat) tube(0, 0, 0.23, 0.15, 0.35, 0.85); // a coat skirt over the legs
  const doc = new Document();
  const buffer = doc.createBuffer();
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer),
    )
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(indices)).setBuffer(buffer));
  const node = doc.createNode('figure').setMesh(doc.createMesh().addPrimitive(prim));
  doc.createScene().addChild(node);
  return new NodeIO().writeBinary(doc);
}
