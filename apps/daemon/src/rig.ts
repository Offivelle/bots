import { type Node, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, flatten, join, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

/**
 * Turns a standing 3D figure (a GLB from Meshy, Tripo, Rodin, TRELLIS… in an A- or T-pose,
 * facing forward) into a character Offivelle Bots can animate. It measures the body (where the legs
 * part, how wide the torso is, where the arms hang, the narrowest point under the head), places
 * Offivelle Bots' standard skeleton there, and weights every point of the mesh to its nearest bones.
 * The same animator as the Common Thread characters then walks, sits, types and waves it.
 *
 * This is automatic rigging, not an artist's: long coats bend with the legs, and unusual bodies
 * get a best guess. Anything it can't find falls back to ordinary proportions.
 */

export interface RigFrame {
  hip: number;
  thigh: number;
  shin: number;
  hipWidth: number;
  torso: number;
  shoulder: number;
  shoulderY: number;
  upperArm: number;
  forearm: number;
  pelvis: number;
}
export interface RigResult {
  glb: Uint8Array;
  frame: RigFrame;
  triangles: number;
  height: number;
  /** What it found, for the owner ("arms: measured" / "arms: guessed"). */
  notes: string[];
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Distance from p to the segment a–b. */
function segDist(p: V3, a: V3, b: V3): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-9)));
  const q: V3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  const d = sub(p, q);
  return Math.sqrt(dot(d, d));
}

/** The x positions present in a horizontal slice, as runs of occupied bins (clusters). */
function clusters(xs: number[], bin: number): Array<{ from: number; to: number; n: number }> {
  if (xs.length === 0) return [];
  const sorted = [...xs].sort((a, b) => a - b);
  const out: Array<{ from: number; to: number; n: number }> = [];
  let cur = { from: sorted[0] as number, to: sorted[0] as number, n: 0 };
  for (const x of sorted) {
    if (x - cur.to > bin) {
      out.push(cur);
      cur = { from: x, to: x, n: 0 };
    }
    cur.to = x;
    cur.n++;
  }
  out.push(cur);
  // Ignore specks (a few stray points) so they don't count as a limb.
  const min = Math.max(3, xs.length * 0.01);
  return out.filter((c) => c.n >= min);
}

interface Landmarks {
  crotch: number;
  legX: [number, number];
  knee: number;
  neck: number;
  shoulderY: number;
  shoulderX: number;
  torsoHalf: number;
  hand: [V3, V3];
  elbow: [V3, V3];
  zc: number;
  notes: string[];
}

/** Find the body's landmarks from its points (feet at y = 0, facing +z, centred on x = 0). */
export function measure(points: Float32Array, H: number): Landmarks {
  const notes: string[] = [];
  const n = points.length / 3;
  const band = (y0: number, y1: number) => {
    const xs: number[] = [];
    const zs: number[] = [];
    for (let i = 0; i < n; i++) {
      const y = points[i * 3 + 1] as number;
      if (y >= y0 && y < y1) {
        xs.push(points[i * 3] as number);
        zs.push(points[i * 3 + 2] as number);
      }
    }
    return { xs, zs };
  };
  const step = H * 0.02;
  const bin = H * 0.012;
  const width = (xs: number[]) => (xs.length ? Math.max(...xs) - Math.min(...xs) : 0);

  // Legs: low slices show two clusters; the crotch is where they join. Garments (open coats,
  // skirts) close the gap early, so only a join at an ordinary height counts; else proportions.
  let crotch = 0;
  let sawTwo = false;
  for (let y = H * 0.04; y < H * 0.6; y += step) {
    const { xs } = band(y, y + step);
    // Two legs: points on both sides, and an empty gap down the middle.
    const two =
      xs.some((x) => x < -H * 0.02) &&
      xs.some((x) => x > H * 0.02) &&
      !xs.some((x) => Math.abs(x) < H * 0.012);
    if (two) sawTwo = true;
    else if (sawTwo) {
      crotch = y;
      break;
    }
  }
  if (crotch >= H * 0.32 && crotch <= H * 0.55) notes.push('legs: measured');
  else {
    notes.push(
      crotch ? 'legs: under a long garment, top of legs estimated' : 'legs: not separate, estimated',
    );
    crotch = H * 0.46;
  }
  const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  // Leg lines: the middle of each side around the knees (shoes splay out, so not lower).
  const knees = band(crotch * 0.4, crotch * 0.7);
  const legX: [number, number] = [
    -clamp(-mean(knees.xs.filter((x) => x < 0)) || H * 0.06, H * 0.035, H * 0.09),
    clamp(mean(knees.xs.filter((x) => x > 0)) || H * 0.06, H * 0.035, H * 0.09),
  ];
  const zc = mean(band(crotch * 0.9, crotch * 1.3).zs);

  // Neck: the narrowest slice just under the head (hoods and collars hide it: then proportions).
  let neck = 0;
  let narrowest = Infinity;
  for (let y = H * 0.78; y < H * 0.9; y += step * 0.5) {
    const w = width(band(y, y + step * 0.5).xs);
    if (w > 0 && w < narrowest) {
      narrowest = w;
      neck = y;
    }
  }
  if (!neck || neck > H * 0.89) neck = H * 0.86;
  const shoulderY = neck - H * 0.04;

  // Torso: the central cluster at chest height; arms are the clusters outside it.
  const chestY = crotch + (shoulderY - crotch) * 0.55;
  const chest = clusters(band(chestY, chestY + step).xs, bin);
  const core = chest.find((c) => c.from <= 0 && c.to >= 0) ?? chest[0];
  const armsApart = chest.length >= 3;
  const torsoHalf = core ? Math.max(-core.from, core.to) * (armsApart ? 1 : 0.62) : H * 0.11;
  const shoulderX = clamp(torsoHalf * 0.85, H * 0.085, H * 0.13);

  // Hands: the lowest slice where something hangs outside the torso, on each side.
  const hands: Array<V3 | null> = [null, null];
  if (armsApart)
    for (let y = shoulderY - step; y > crotch * 0.6; y -= step) {
      const { xs, zs } = band(y, y + step);
      for (const [k, sign] of [
        [0, -1],
        [1, 1],
      ] as const) {
        const out = xs
          .map((x, i) => [x, zs[i] as number] as const)
          .filter(([x]) => x * sign > torsoHalf * 1.05);
        if (out.length >= 3) hands[k] = [mean(out.map((p) => p[0])), y, mean(out.map((p) => p[1]))];
      }
    }
  // Arms hanging by the sides: wrists about level with the top of the legs.
  const guess = (sign: number): V3 => [sign * (shoulderX + H * 0.035), crotch, zc];
  const hand: [V3, V3] = [hands[0] ?? guess(-1), hands[1] ?? guess(1)];
  notes.push(hands[0] && hands[1] ? 'arms: measured' : 'arms: close to the body, estimated');
  const elbow = hand.map((h, k) => {
    const s: V3 = [(k ? 1 : -1) * shoulderX, shoulderY, zc];
    return [
      (s[0] + h[0]) / 2 + (k ? 1 : -1) * H * 0.01,
      (s[1] + h[1]) / 2,
      (s[2] + h[2]) / 2 - H * 0.01,
    ] as V3;
  }) as [V3, V3];
  return { crotch, legX, knee: crotch * 0.52, neck, shoulderY, shoulderX, torsoHalf, hand, elbow, zc, notes };
}

export const JOINTS = [
  'base',
  'hips',
  'legL',
  'shinL',
  'legR',
  'shinR',
  'torso',
  'armL',
  'foreL',
  'phone',
  'armR',
  'foreR',
  'cup',
  'head',
  'eyes',
] as const;
type Joint = (typeof JOINTS)[number];

/** Weights for one point: up to four bones (by nearness to each bone, within sensible regions). */
function weigh(p: V3, L: Landmarks, world: Record<Joint, V3>, H: number): Array<[number, number]> {
  const side = p[0] < 0 ? 0 : 1;
  const s = side ? 'R' : 'L';
  const segs: Array<[Joint, V3, V3]> = [
    ['hips', [0, L.crotch - H * 0.02, L.zc], world.torso],
    ['torso', world.torso, [0, L.neck, L.zc]],
  ];
  if (p[1] > L.neck - H * 0.04) segs.push(['head', world.head, [0, H, L.zc]]);
  const legTop = world.legL[1] + H * 0.03;
  if (p[1] < legTop) {
    segs.push([`leg${s}` as Joint, world[`leg${s}` as Joint], world[`shin${s}` as Joint]]);
    segs.push([`shin${s}` as Joint, world[`shin${s}` as Joint], [world[`shin${s}` as Joint][0], 0, L.zc]]);
  }
  const outside = Math.abs(p[0]) > L.shoulderX * 0.8;
  if (outside && p[1] > L.crotch * 0.6 && p[1] < L.shoulderY + H * 0.06) {
    const hand = L.hand[side] as V3;
    const tip: V3 = [hand[0] * 1.05, hand[1] - H * 0.04, hand[2]];
    segs.push([`arm${s}` as Joint, world[`arm${s}` as Joint], world[`fore${s}` as Joint]]);
    segs.push([`fore${s}` as Joint, world[`fore${s}` as Joint], tip]);
  }
  const scored = segs
    .map(([j, a, b]) => [JOINTS.indexOf(j), segDist(p, a, b)] as [number, number])
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2);
  // Smooth blend between the two nearest bones: equal at equal distance, one bone when far apart.
  const [a, b] = scored as [[number, number], [number, number] | undefined];
  if (!b) return [[a[0], 1]];
  const wa = 1 / (a[1] * a[1] + 1e-6) ** 2;
  const wb = 1 / (b[1] * b[1] + 1e-6) ** 2;
  return [
    [a[0], wa / (wa + wb)],
    [b[0], wb / (wa + wb)],
  ];
}

/** Rig a GLB: simplify, stand it on the floor at `height` metres, add the skeleton and weights. */
export async function rigCharacter(
  input: Uint8Array,
  opts: { height?: number; turn?: boolean; maxTriangles?: number } = {},
): Promise<RigResult> {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.readBinary(input);
  // Start from a plain still model: one mesh, no old skeleton or animation.
  const root = doc.getRoot();
  for (const anim of root.listAnimations()) anim.dispose();
  for (const node of root.listNodes()) node.setSkin(null);
  for (const skin of root.listSkins()) skin.dispose();
  // keepSolidTextures: finding one-color textures means decoding images (sharp), which the
  // desktop app doesn't ship.
  await doc.transform(
    dequantize(),
    flatten(),
    join({ keepNamed: false }),
    weld(),
    prune({ keepSolidTextures: true }),
  );
  const meshNode = root.listNodes().find((n) => n.getMesh());
  const mesh = meshNode?.getMesh();
  if (!meshNode || !mesh) throw new Error('No 3D mesh in this file.');
  const prims = mesh.listPrimitives();
  let triangles = prims.reduce((t, p) => t + (p.getIndices()?.getCount() ?? 0) / 3, 0);
  const max = opts.maxTriangles ?? 60_000;
  if (triangles > max) {
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: max / triangles, error: 0.01 }));
    triangles = prims.reduce((t, p) => t + (p.getIndices()?.getCount() ?? 0) / 3, 0);
  }

  // Put it on the floor, facing +z, at the chosen height: bake the node's transform into the points.
  const worldMatrix = meshNode.getWorldMatrix();
  const all: number[] = [];
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION');
    if (!pos) continue;
    const v: number[] = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      const [x, y, z] = v as V3;
      const m = worldMatrix;
      all.push(
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      );
    }
  }
  let min: V3 = [Infinity, Infinity, Infinity];
  let maxV: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < all.length; i += 3) {
    min = [
      Math.min(min[0], all[i] as number),
      Math.min(min[1], all[i + 1] as number),
      Math.min(min[2], all[i + 2] as number),
    ];
    maxV = [
      Math.max(maxV[0], all[i] as number),
      Math.max(maxV[1], all[i + 1] as number),
      Math.max(maxV[2], all[i + 2] as number),
    ];
  }
  const H = opts.height ?? 1.75;
  const scale = H / Math.max(maxV[1] - min[1], 1e-6);
  const cx = (min[0] + maxV[0]) / 2;
  const cz = (min[2] + maxV[2]) / 2;
  const turn = opts.turn ? -1 : 1;
  const place = (x: number, y: number, z: number): V3 => [
    (x - cx) * scale * turn,
    (y - min[1]) * scale,
    (z - cz) * scale * turn,
  ];
  // Write the placed points back, and drop the node's own transform.
  let k = 0;
  const flat = new Float32Array(all.length);
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION');
    if (!pos) continue;
    const out = new Float32Array(pos.getCount() * 3);
    for (let i = 0; i < pos.getCount(); i++) {
      const p = place(all[k * 3] as number, all[k * 3 + 1] as number, all[k * 3 + 2] as number);
      out.set(p, i * 3);
      flat.set(p, k * 3);
      k++;
    }
    pos.setArray(out);
    // Normals follow the turn (scale is uniform, so they only flip with it).
    const normal = prim.getAttribute('NORMAL');
    if (normal && turn < 0) {
      const v: number[] = [0, 0, 0];
      for (let i = 0; i < normal.getCount(); i++) {
        normal.getElement(i, v);
        normal.setElement(i, [-(v[0] as number), v[1] as number, -(v[2] as number)]);
      }
    }
  }
  meshNode.setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const L = measure(flat, H);
  const hipsY = L.crotch + H * 0.055;
  const torsoY = hipsY + H * 0.03;
  const world: Record<Joint, V3> = {
    base: [0, 0, 0],
    hips: [0, hipsY, L.zc],
    legL: [L.legX[0], L.crotch + H * 0.02, L.zc],
    shinL: [L.legX[0], L.knee, L.zc],
    legR: [L.legX[1], L.crotch + H * 0.02, L.zc],
    shinR: [L.legX[1], L.knee, L.zc],
    torso: [0, torsoY, L.zc],
    armL: [-L.shoulderX, L.shoulderY, L.zc],
    foreL: L.elbow[0],
    phone: [L.hand[0][0], L.hand[0][1], L.hand[0][2] + H * 0.035],
    armR: [L.shoulderX, L.shoulderY, L.zc],
    foreR: L.elbow[1],
    cup: [L.hand[1][0], L.hand[1][1], L.hand[1][2] + H * 0.035],
    head: [0, L.neck, L.zc],
    eyes: [0, L.neck + (H - L.neck) * 0.45, L.zc],
  };
  const parent: Record<Joint, Joint | null> = {
    base: null,
    hips: 'base',
    legL: 'hips',
    shinL: 'legL',
    legR: 'hips',
    shinR: 'legR',
    torso: 'hips',
    armL: 'torso',
    foreL: 'armL',
    phone: 'foreL',
    armR: 'torso',
    foreR: 'armR',
    cup: 'foreR',
    head: 'torso',
    eyes: 'head',
  };
  const nodes = {} as Record<Joint, Node>;
  for (const j of JOINTS) {
    const up = parent[j];
    const t = up ? sub(world[j], world[up]) : world[j];
    nodes[j] = doc.createNode(j).setTranslation(t);
    if (up) nodes[up].addChild(nodes[j]);
  }
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  scene?.addChild(nodes.base);
  const buffer = root.listBuffers()[0] ?? doc.createBuffer();
  const ibm = new Float32Array(JOINTS.length * 16);
  JOINTS.forEach((j, i) => {
    const [x, y, z] = world[j];
    ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1], i * 16);
  });
  const skin = doc
    // The tag inside every character file made here; kept from before the rename so the files
    // people already have still load.
    .createSkin('myworld')
    .setSkeleton(nodes.base)
    .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
  for (const j of JOINTS) skin.addJoint(nodes[j]);
  meshNode.setSkin(skin);

  k = 0;
  for (const prim of prims) {
    const count = prim.getAttribute('POSITION')?.getCount() ?? 0;
    const joints = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++, k++) {
      const w = weigh(
        [flat[k * 3] as number, flat[k * 3 + 1] as number, flat[k * 3 + 2] as number],
        L,
        world,
        H,
      );
      w.forEach(([joint, weight], slot) => {
        joints[i * 4 + slot] = joint;
        weights[i * 4 + slot] = weight;
      });
    }
    prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(joints).setBuffer(buffer));
    prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(weights).setBuffer(buffer));
  }

  const frame: RigFrame = {
    hip: hipsY,
    thigh: world.legL[1] - L.knee,
    shin: L.knee,
    hipWidth: (L.legX[1] - L.legX[0]) / 2,
    torso: L.neck - torsoY,
    shoulder: L.shoulderX,
    shoulderY: L.shoulderY - torsoY,
    upperArm: Math.hypot(...sub(world.foreR, world.armR)),
    forearm: Math.hypot(...sub(world.cup, world.foreR)),
    pelvis: hipsY - L.crotch + H * 0.06,
  };
  scene?.setExtras({ myworld: { frame, height: H, triangles } });
  // (meshopt's quantization replaces the skin with one whose bind matrices match the new scale.)
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  return {
    glb: await io.writeBinary(doc),
    frame,
    triangles: Math.round(triangles),
    height: H,
    notes: L.notes,
  };
}

/** Make any uploaded object light for the web: one mesh, at most `maxTriangles`, compressed. */
export async function lighten(
  input: Uint8Array,
  maxTriangles = 80_000,
): Promise<{ glb: Uint8Array; triangles: number }> {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.readBinary(input);
  await doc.transform(dequantize(), weld(), prune({ keepSolidTextures: true }));
  const count = () =>
    doc
      .getRoot()
      .listMeshes()
      .flatMap((m) => m.listPrimitives())
      .reduce(
        (t, p) => t + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION')?.getCount() ?? 0) / 3,
        0,
      );
  let triangles = count();
  if (triangles === 0) throw new Error('No 3D mesh in this file.');
  if (triangles > maxTriangles) {
    await doc.transform(
      simplify({ simplifier: MeshoptSimplifier, ratio: maxTriangles / triangles, error: 0.01 }),
    );
    triangles = count();
  }
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  return { glb: await io.writeBinary(doc), triangles: Math.round(triangles) };
}
