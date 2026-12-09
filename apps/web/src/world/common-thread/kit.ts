import {
  Bone,
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  type Material,
  Mesh,
  type Object3D,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  TubeGeometry,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Finish, finish } from './materials.ts';

/**
 * The Common Thread character kit. A character is authored as rigid pieces hung on named
 * joints (+Z forward, metres, feet on y = 0), then baked into one skinned mesh per surface
 * family, each piece weighted fully to its joint. Every character shares the same joint names,
 * so one procedural animator drives them all.
 */
export type V3 = [number, number, number];
export interface Paint {
  color: string;
  finish: Finish;
}
export const paint = (color: string, f: Finish = 'knit'): Paint => ({ color, finish: f });

/** Shared anchors of the collection palette. */
export const ANCHOR = {
  sage: paint('#91a38a'),
  clay: paint('#c96642', 'twill'),
  ink: paint('#303c40', 'twill'),
  oat: paint('#eee2ca'),
  brass: paint('#c79b54', 'metal'),
  dark: paint('#222d30', 'gloss'),
  eye: paint('#fff4de', 'gloss'),
  rubber: paint('#f1e7d5', 'satin'),
};

const sphere = new SphereGeometry(1, 18, 14);
const sphereLo = new SphereGeometry(1, 10, 8);
const round = new RoundedBoxGeometry(1, 1, 1, 2, 0.18);
const cylinder = new CylinderGeometry(1, 1, 1, 14, 1);
const taper = new CylinderGeometry(0.72, 1, 1, 14, 1);

function piece(
  parent: Object3D,
  geometry: BufferGeometry,
  p: Paint,
  pos: V3,
  scale: V3,
  rot: V3,
  own = false,
) {
  const mesh = new Mesh(geometry);
  mesh.position.set(...pos);
  mesh.scale.set(...scale);
  mesh.rotation.set(...rot);
  mesh.userData.paint = p;
  mesh.userData.own = own;
  parent.add(mesh);
  return mesh;
}
const small = (scale: V3) => Math.max(...scale) < 0.06;
export const oval = (o: Object3D, p: Paint, pos: V3, scale: V3, rot: V3 = [0, 0, 0]) =>
  piece(o, small(scale) ? sphereLo : sphere, p, pos, scale, rot);
export const box = (o: Object3D, p: Paint, pos: V3, scale: V3, rot: V3 = [0, 0, 0]) =>
  piece(o, round, p, pos, scale, rot);
/** A cylinder; `scale` is [radius x, height, radius z]. */
export const rod = (o: Object3D, p: Paint, pos: V3, scale: V3, rot: V3 = [0, 0, 0]) =>
  piece(o, cylinder, p, pos, scale, rot);
/** A cylinder narrower at the top (sleeves, trouser legs, beaks). */
export const cone = (o: Object3D, p: Paint, pos: V3, scale: V3, rot: V3 = [0, 0, 0]) =>
  piece(o, taper, p, pos, scale, rot);
export function line(o: Object3D, p: Paint, points: V3[], width = 0.008, closed = false) {
  const curve = new CatmullRomCurve3(
    points.map((v) => new Vector3(...v)),
    closed,
  );
  const tube = new TubeGeometry(curve, Math.max(12, points.length * 4), width, 5, closed);
  return piece(o, tube, p, [0, 0, 0], [1, 1, 1], [0, 0, 0], true);
}
export function joint(parent: Object3D, name: string, position: V3) {
  const bone = new Bone();
  bone.name = name;
  bone.position.set(...position);
  parent.add(bone);
  return bone;
}
/** A closed outline (glasses rims, panels) from an ellipse or a rounded rectangle. */
export function outline(w: number, h: number, square = 0, n = 14): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const k =
      square > 0
        ? 1 / (Math.abs(c) ** (2 + square * 6) + Math.abs(s) ** (2 + square * 6)) ** (1 / (2 + square * 6))
        : 1;
    out.push([c * w * k, s * h * k, 0]);
  }
  return out;
}

/** The collection signature: a broken loop crossed by three offset stitches. */
export function emblem(
  o: Object3D,
  at: V3,
  size = 1,
  loop: Paint = ANCHOR.oat,
  stitch: Paint = ANCHOR.brass,
) {
  const e = new Group();
  e.position.set(...at);
  e.scale.setScalar(size);
  o.add(e);
  line(
    e,
    loop,
    [
      [-0.026, 0.028, 0],
      [-0.045, 0, 0],
      [-0.02, -0.03, 0],
      [0.022, -0.03, 0],
      [0.04, 0, 0],
      [0.022, 0.02, 0],
    ],
    0.006,
  );
  for (let i = 0; i < 3; i++)
    line(
      e,
      stitch,
      [
        [-0.013 + i * 0.013, -0.016, 0.003],
        [-0.007 + i * 0.013, 0.015, 0.003],
      ],
      0.003,
    );
  return e;
}

/** Three body families; all fit the same doors, seats (0.46 m) and desks (0.75 m). */
export interface Frame {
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
export const FRAMES: Record<'compact' | 'standard' | 'tall', Frame> = {
  compact: {
    hip: 0.72,
    thigh: 0.36,
    shin: 0.325,
    hipWidth: 0.14,
    torso: 0.66,
    shoulder: 0.285,
    shoulderY: 0.395,
    upperArm: 0.24,
    forearm: 0.295,
    pelvis: 0.175,
  },
  standard: {
    hip: 0.82,
    thigh: 0.41,
    shin: 0.375,
    hipWidth: 0.13,
    torso: 0.62,
    shoulder: 0.255,
    shoulderY: 0.41,
    upperArm: 0.27,
    forearm: 0.31,
    pelvis: 0.165,
  },
  tall: {
    hip: 0.92,
    thigh: 0.46,
    shin: 0.425,
    hipWidth: 0.12,
    torso: 0.66,
    shoulder: 0.245,
    shoulderY: 0.45,
    upperArm: 0.3,
    forearm: 0.33,
    pelvis: 0.155,
  },
};
export type JointName =
  | 'hips'
  | 'torso'
  | 'head'
  | 'eyes'
  | 'armL'
  | 'armR'
  | 'foreL'
  | 'foreR'
  | 'legL'
  | 'legR'
  | 'shinL'
  | 'shinR'
  | 'phone'
  | 'cup';
export interface Rig {
  root: Group;
  frame: Frame;
  j: Record<JointName, Bone>;
  /** Left side is -1, right side +1, in the order [L, R]. */
  sides: Array<[side: -1 | 1, suffix: 'L' | 'R']>;
}
/** The shared skeleton: base → hips → legs/shins, torso → arms/forearms, head → eyes; props in the hands. */
export function skeleton(frame: Frame, headY = 0.035, eyeY = 0.065): Rig {
  const root = new Group();
  const base = joint(root, 'base', [0, 0, 0]);
  const hips = joint(base, 'hips', [0, frame.hip, 0]);
  const torso = joint(hips, 'torso', [0, 0.04, 0]);
  const head = joint(torso, 'head', [0, frame.torso, 0]);
  const eyes = joint(head, 'eyes', [0, headY + eyeY, 0]);
  const j = { hips, torso, head, eyes } as Rig['j'];
  const sides: Rig['sides'] = [
    [-1, 'L'],
    [1, 'R'],
  ];
  for (const [side, s] of sides) {
    const leg = joint(hips, `leg${s}`, [side * frame.hipWidth, -0.035, 0]);
    const shin = joint(leg, `shin${s}`, [0, -frame.thigh, 0]);
    const arm = joint(torso, `arm${s}`, [side * frame.shoulder, frame.shoulderY, 0]);
    const fore = joint(arm, `fore${s}`, [side * 0.045, -frame.upperArm, 0]);
    Object.assign(j, { [`leg${s}`]: leg, [`shin${s}`]: shin, [`arm${s}`]: arm, [`fore${s}`]: fore });
  }
  j.phone = joint(j.foreL, 'phone', [0, -frame.forearm + 0.005, 0.06]);
  j.cup = joint(j.foreR, 'cup', [0, -frame.forearm + 0.005, 0.06]);
  return { root, frame, j, sides };
}

/** Hand props: a phone and a clay cup. Hidden by scaling their joint to nothing. */
export function props(rig: Rig, screen: Paint = ANCHOR.sage) {
  box(rig.j.phone, ANCHOR.dark, [0, 0, 0], [0.08, 0.145, 0.015]);
  box(rig.j.phone, screen, [0, 0, 0.009], [0.066, 0.12, 0.003]);
  box(rig.j.cup, ANCHOR.clay, [0, 0, 0], [0.09, 0.115, 0.09]);
  box(rig.j.cup, ANCHOR.rubber, [0, 0.062, 0], [0.105, 0.02, 0.105]);
}

const tint = new Color();
/** One piece's geometry in root space, with its colour (and joint weights, when skinned). */
function flatten(mesh: Mesh, bone: number | null) {
  const source = mesh.geometry;
  const g = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(g.attributes))
    if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
  g.applyMatrix4(mesh.matrixWorld);
  const count = g.getAttribute('position').count;
  tint.set((mesh.userData.paint as Paint).color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([tint.r, tint.g, tint.b], i * 3);
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  if (bone !== null) {
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      skinIndex[i * 4] = bone;
      skinWeight[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndex, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(skinWeight, 4));
  }
  if (mesh.userData.own) source.dispose();
  return g;
}
/** Static decor: merge pieces into one mesh per surface family (a few draw calls per room). */
export function bakeStatic(group: Group, material: (kind: Finish) => Material): Group {
  group.updateMatrixWorld(true);
  const pieces: Mesh[] = [];
  group.traverse((o) => {
    if (o instanceof Mesh && o.userData.paint) pieces.push(o);
  });
  const families = new Map<Finish, BufferGeometry[]>();
  for (const mesh of pieces) {
    const kind = (mesh.userData.paint as Paint).finish;
    families.set(kind, [...(families.get(kind) ?? []), flatten(mesh, null)]);
  }
  const out = new Group();
  for (const [kind, list] of families) {
    const geometry = mergeGeometries(list);
    for (const g of list) g.dispose();
    if (!geometry) continue;
    const mesh = new Mesh(geometry, material(kind));
    mesh.castShadow = kind !== 'glow';
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  return out;
}
/** Merge every piece into one skinned mesh per surface family. Returns the finished template. */
export function bake(rig: Rig, extra: Record<string, unknown> = {}): Group {
  const { root } = rig;
  root.updateMatrixWorld(true);
  const bones: Bone[] = [];
  const pieces: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Bone).isBone) bones.push(o as Bone);
    else if (o instanceof Mesh && o.userData.paint) pieces.push(o);
  });
  const index = new Map(bones.map((b, i) => [b, i]));
  const families = new Map<Finish, BufferGeometry[]>();
  for (const mesh of pieces) {
    let owner: Object3D | null = mesh.parent;
    while (owner && !(owner as Bone).isBone) owner = owner.parent;
    const g = flatten(mesh, owner ? (index.get(owner as Bone) ?? 0) : 0);
    const kind = (mesh.userData.paint as Paint).finish;
    families.set(kind, [...(families.get(kind) ?? []), g]);
    mesh.removeFromParent();
  }
  const skin = new Skeleton(bones);
  let triangles = 0;
  for (const [kind, list] of families) {
    const geometry = mergeGeometries(list);
    for (const g of list) g.dispose();
    if (!geometry) continue;
    triangles += geometry.getAttribute('position').count / 3;
    const mesh = new SkinnedMesh(geometry, finish(kind));
    mesh.name = `thread-${kind}`;
    mesh.castShadow = mesh.receiveShadow = true;
    // Bind-pose bounds don't follow the animation; never let the camera cull a walking body.
    mesh.frustumCulled = false;
    root.add(mesh);
    mesh.bind(skin);
  }
  root.userData.rig = { frame: rig.frame, triangles, draws: families.size, ...extra };
  return root;
}

/** Where the front of an ellipsoid (head) is at (x, y): for sitting features on the surface. */
export function front(radius: V3, centerY: number, x: number, y: number, inset = 0) {
  const [rx, ry, rz] = radius;
  const k = 1 - (x / rx) ** 2 - ((y - centerY) / ry) ** 2;
  return Math.sqrt(Math.max(0, k)) * rz - inset;
}

// ————— Shared garment and face construction —————

export interface Eyes {
  /** Half distance between the eyes. */
  x: number;
  /** Height on the eyes joint (relative to it). */
  y?: number;
  w: number;
  h: number;
  iris: Paint;
  /** Where the eye surface sits (z of the eye white's centre). */
  z: number;
  /** Look direction offset of the pupils, in metres. */
  look?: [number, number];
  white?: Paint;
}
/** Large off-white eyes, dark limbal rim, iris, pupil and a shared highlight. On the blinking joint. */
export function eyes(rig: Rig, e: Eyes) {
  const y = e.y ?? 0;
  const [lx, ly] = e.look ?? [0, 0];
  for (const side of [-1, 1]) {
    const x = side * e.x;
    oval(rig.j.eyes, e.white ?? ANCHOR.eye, [x, y, e.z], [e.w, e.h, e.w * 0.55]);
    const iz = e.z + e.w * 0.48;
    oval(rig.j.eyes, ANCHOR.dark, [x - side * 0.01 + lx, y + ly, iz], [e.w * 0.52, e.h * 0.6, 0.012]);
    oval(rig.j.eyes, e.iris, [x - side * 0.01 + lx, y + ly, iz + 0.006], [e.w * 0.43, e.h * 0.52, 0.012]);
    oval(
      rig.j.eyes,
      ANCHOR.dark,
      [x - side * 0.012 + lx, y + ly + 0.003, iz + 0.014],
      [e.w * 0.24, e.h * 0.32, 0.007],
    );
    oval(
      rig.j.eyes,
      ANCHOR.eye,
      [x - side * 0.012 - 0.008 + lx, y + ly + e.h * 0.22, iz + 0.02],
      [0.009, 0.01, 0.004],
    );
  }
}
/** Asymmetrical brows (the right one lifts a little). */
export function brows(rig: Rig, p: Paint, x: number, y: number, z: number, width = 0.05, thick = 0.012) {
  for (const side of [-1, 1]) {
    const lift = side > 0 ? 0.012 : 0;
    line(
      rig.j.head,
      p,
      [
        [side * x - width, y + lift - 0.006, z - 0.012],
        [side * x, y + lift + 0.012 + side * 0.004, z],
        [side * x + width, y + lift - 0.004, z - 0.014],
      ].map(([a, b, c]) => [a, b, c] as V3),
      thick,
    );
  }
}
/** A small offset smile. */
export function smile(rig: Rig, y: number, z: number, width = 0.05, p: Paint = ANCHOR.dark) {
  line(
    rig.j.head,
    p,
    [
      [-width * 0.8, y + 0.006, z - 0.006],
      [width * 0.15, y - 0.008, z],
      [width, y + 0.01, z - 0.008],
    ],
    0.0045,
  );
}
export type GlassShape = 'square' | 'oval' | 'round' | 'narrow' | 'goggle' | 'wrap';
export interface Glasses {
  shape: GlassShape;
  frame: Paint;
  /** Eye half-distance, height (on the head joint) and front z. */
  x: number;
  y: number;
  z: number;
  /** Half width of the head at the temples. */
  temple: number;
  size?: number;
  lens?: Paint;
}
export function glasses(rig: Rig, g: Glasses) {
  const s = g.size ?? 1;
  const h = rig.j.head;
  const rim = {
    square: [0.085, 0.075, 0.6],
    oval: [0.08, 0.06, 0],
    round: [0.072, 0.072, 0],
    narrow: [0.085, 0.042, 0.4],
    goggle: [0.09, 0.07, 0.35],
    wrap: [0.09, 0.055, 0.5],
  }[g.shape] as V3;
  const thick = g.shape === 'goggle' ? 0.02 : g.shape === 'wrap' ? 0.017 : 0.011;
  for (const side of [-1, 1]) {
    const cx = side * g.x;
    const pts = outline(rim[0] * s, rim[1] * s, rim[2]).map(
      ([a, b]) => [cx + a, g.y + b, g.z - Math.abs(a) * 0.12] as V3,
    );
    line(h, g.frame, pts, thick, true);
    if (g.lens) oval(h, g.lens, [cx, g.y, g.z - 0.01], [rim[0] * s * 0.95, rim[1] * s * 0.95, 0.006]);
    // Temple arm back to the ear.
    line(
      h,
      g.frame,
      [
        [side * (g.x + rim[0] * s), g.y + rim[1] * s * 0.4, g.z - 0.02],
        [side * g.temple, g.y + 0.01, g.z * 0.45],
        [side * (g.temple + 0.005), g.y, -0.02],
      ],
      g.shape === 'goggle' ? 0.016 : 0.008,
    );
  }
  // Bridge (a strap all round for goggles, a continuous brow bar for wraps).
  line(
    h,
    g.frame,
    [
      [-g.x + rim[0] * s * 0.95, g.y + rim[1] * 0.3, g.z],
      [0, g.y + rim[1] * (g.shape === 'wrap' ? 0.9 : 0.45), g.z + 0.01],
      [g.x - rim[0] * s * 0.95, g.y + rim[1] * 0.3, g.z],
    ],
    thick,
  );
  if (g.shape === 'goggle')
    line(
      h,
      g.frame,
      [
        [-g.temple, g.y, -0.02],
        [0, g.y + 0.02, -g.temple * 1.05],
        [g.temple, g.y, -0.02],
      ],
      0.018,
    );
}

export interface Pants {
  style: 'cargo' | 'wide' | 'denim' | 'culottes' | 'shorts' | 'pleated';
  color: Paint;
  /** Pocket and cuff accents. */
  accent?: Paint;
  /** What shows below a short hem (ankles, socks, legs). */
  ankle?: Paint;
  width?: number;
}
export interface Shoes {
  upper: Paint;
  sole: Paint;
  accent: Paint;
  lace?: Paint;
  style?: 'chunky' | 'runner' | 'boot';
}
export function trousers(rig: Rig, p: Pants, shoes: Shoes) {
  const f = rig.frame;
  const w = p.width ?? (p.style === 'denim' ? 0.125 : p.style === 'shorts' ? 0.14 : 0.148);
  const accent = p.accent ?? p.color;
  // Seat of the trousers.
  oval(rig.j.hips, p.color, [0, -0.015, 0], [f.hipWidth + w * 0.78, 0.16, 0.165]);
  for (const [side, s] of rig.sides) {
    const leg = rig.j[`leg${s}`];
    const shin = rig.j[`shin${s}`];
    const short = p.style === 'shorts';
    oval(
      leg,
      p.color,
      [0, -f.thigh * (short ? 0.36 : 0.47), 0],
      [w, f.thigh * (short ? 0.5 : 0.68), w * 1.04],
    );
    if (p.style === 'cargo' || p.style === 'shorts') {
      box(leg, accent, [side * (w * 0.72), -f.thigh * 0.5, 0.05], [0.075, 0.15, 0.14]);
      box(leg, p.color, [side * (w * 0.76), -f.thigh * 0.34, 0.058], [0.08, 0.045, 0.15]);
      oval(leg, ANCHOR.brass, [side * (w * 1.03), -f.thigh * 0.36, 0.122], [0.012, 0.012, 0.006]);
    }
    if (p.style === 'pleated')
      for (const dx of [-0.035, 0.03])
        line(
          leg,
          accent,
          [
            [dx, -0.04, w * 1.0],
            [dx * 1.2, -f.thigh * 0.45, w * 1.03],
            [dx * 1.3, -f.thigh * 0.8, w * 0.98],
          ],
          0.003,
        );
    if (p.style === 'denim') {
      line(
        leg,
        accent,
        [
          [side * w * 0.98, -0.02, 0],
          [side * w * 1.0, -f.thigh * 0.5, 0.005],
          [side * w * 0.96, -f.thigh, 0],
        ],
        0.004,
      );
      box(leg, accent, [side * 0.02, -0.06, w * 0.88], [0.08, 0.008, 0.03], [0.3, 0, 0]);
    }
    if (short) {
      // Hem above the knee; the leg itself shows below.
      rod(leg, accent, [0, -f.thigh * 0.8, 0], [w * 1.04, 0.05, w * 1.06]);
      const ankle = p.ankle ?? ANCHOR.oat;
      rod(leg, ankle, [0, -f.thigh * 0.9, 0], [0.032, f.thigh * 0.3, 0.032]);
      rod(shin, ankle, [0, -f.shin * 0.4, 0], [0.03, f.shin * 0.8, 0.03]);
    } else if (p.style === 'culottes') {
      cone(shin, p.color, [0, -f.shin * 0.15, 0], [w * 1.18, f.shin * 0.48, w * 1.15]);
      rod(shin, accent, [0, -f.shin * 0.39, 0], [w * 1.2, 0.04, w * 1.17]);
      rod(shin, p.ankle ?? ANCHOR.oat, [0, -f.shin * 0.6, 0], [0.042, f.shin * 0.42, 0.042]);
    } else {
      const flare = p.style === 'denim' ? 0.97 : 1.12;
      const length = f.shin - 0.18;
      // Wide legs flare to the hem; denim tapers.
      cone(
        shin,
        p.color,
        [0, -length / 2 + 0.02, 0],
        [w * flare, length + 0.06, w * flare * 0.96],
        [p.style === 'denim' ? Math.PI : 0, 0, 0],
      );
      // Hem: a soft turned-up band the size of the leg opening.
      const hem = p.style === 'denim' ? w * 0.78 : w * flare * 1.03;
      rod(shin, accent, [0, -length + 0.03, 0], [hem, 0.05, hem * 0.97]);
    }
    shoe(shin, f.shin, shoes);
  }
}
/** Thick segmented soles; laces and side tabs. Sits on the floor at the shin's length. */
export function shoe(shin: Object3D, length: number, s: Shoes) {
  const y = -length;
  const style = s.style ?? 'chunky';
  const lace = s.lace ?? ANCHOR.rubber;
  if (style === 'boot') {
    box(shin, s.sole, [0, y + 0.03, 0.07], [0.24, 0.06, 0.4]);
    box(shin, s.upper, [0, y + 0.12, 0.05], [0.22, 0.14, 0.36]);
    box(shin, s.upper, [0, y + 0.22, -0.01], [0.19, 0.16, 0.2]);
    box(shin, s.accent, [0, y + 0.29, -0.01], [0.2, 0.035, 0.21]);
    for (let i = 0; i < 3; i++)
      line(
        shin,
        lace,
        [
          [-0.05, y + 0.16 + i * 0.04, 0.1 - i * 0.02],
          [0, y + 0.17 + i * 0.04, 0.11 - i * 0.02],
          [0.05, y + 0.16 + i * 0.04, 0.1 - i * 0.02],
        ],
        0.005,
      );
    return;
  }
  const lean = style === 'runner' ? 0.82 : 1;
  box(shin, ANCHOR.dark, [0, y + 0.025, 0.08], [0.25 * lean, 0.05, 0.43]);
  box(shin, s.sole, [0, y + 0.055, 0.09], [0.265 * lean, style === 'runner' ? 0.07 : 0.09, 0.45]);
  box(shin, s.upper, [0, y + 0.12, 0.065], [0.238 * lean, 0.115, 0.36]);
  box(shin, s.accent, [0, y + 0.135, 0.11], [0.216 * lean, 0.09, 0.32]);
  box(shin, s.upper, [0, y + 0.2, -0.025], [0.17 * lean, 0.085, 0.14]);
  for (let i = 0; i < 4; i++) {
    line(
      shin,
      lace,
      [
        [-0.06 * lean, y + 0.19 - i * 0.009, 0.015 + i * 0.037],
        [0, y + 0.203 - i * 0.009, 0.025 + i * 0.037],
        [0.06 * lean, y + 0.19 - i * 0.009, 0.015 + i * 0.037],
      ],
      0.006,
    );
    if (style === 'chunky')
      for (const side of [-1, 1])
        box(shin, ANCHOR.ink, [side * 0.126, y + 0.047, -0.045 + i * 0.078], [0.012, 0.025, 0.02]);
  }
}

export interface Top {
  style: 'hoodie' | 'sweater' | 'cardigan' | 'coat' | 'puffer' | 'sweatshirt' | 'turtleneck' | 'tee';
  color: Paint;
  /** Second colour: panels, plackets, linings. */
  panel?: Paint;
  /** Rib cuffs and hems. */
  cuff?: Paint;
  /** A shirt or knit underneath (cardigans, open coats). */
  under?: Paint;
  /** Body half-width; oversize garments go wider. */
  width?: number;
  /** Coats: how far the skirt reaches down the thigh (0–1). */
  length?: number;
  /** Where the emblem badge sits. */
  badge?: V3 | false;
}
/** The torso garment. Returns the body half-width (for layers). */
export function top(rig: Rig, t: Top) {
  const f = rig.frame;
  const T = f.torso;
  const W = t.width ?? 0.3;
  const D = W * 0.72;
  const panel = t.panel ?? t.color;
  const cuff = t.cuff ?? panel;
  const torso = rig.j.torso;
  oval(torso, t.color, [0, T * 0.34, 0], [W, T * 0.53, D]);
  if (t.style === 'puffer') {
    // Barrel of quilted channels.
    for (let i = 0; i < 5; i++) {
      const y = T * (0.02 + i * 0.15);
      const r = W * (1.08 - Math.abs(i - 1.6) * 0.06);
      oval(torso, t.color, [0, y, 0], [r, T * 0.1, r * 0.76]);
    }
  }
  // Hem band.
  if (t.style !== 'coat') rod(torso, cuff, [0, -0.01, 0], [W * 0.82, 0.08, D * 0.86]);
  // Shoulders (dropped).
  for (const side of [-1, 1])
    oval(torso, t.color, [side * W * 0.6, T * 0.64, 0], [W * 0.36, T * 0.13, D * 0.78]);
  const neck = T * 0.78;
  switch (t.style) {
    case 'hoodie':
      oval(torso, t.under ?? ANCHOR.oat, [0, neck - 0.03, -0.055], [W * 0.73, T * 0.2, D * 0.82]);
      oval(torso, panel, [0, neck, 0.005], [W * 0.52, T * 0.11, D * 0.5]);
      for (const side of [-1, 1]) {
        line(
          torso,
          ANCHOR.oat,
          [
            [side * 0.07, neck - 0.02, D * 0.6],
            [side * 0.08, neck - 0.14, D * 1.02],
            [side * 0.09, neck - 0.23, D * 1.05],
          ],
          0.008,
        );
        box(torso, ANCHOR.brass, [side * 0.09, neck - 0.235, D * 1.05], [0.016, 0.024, 0.015]);
      }
      // Kangaroo pocket.
      box(torso, panel, [0, T * 0.12, D * 0.93], [W * 1.05, T * 0.2, 0.04]);
      break;
    case 'sweater':
    case 'sweatshirt':
    case 'tee':
      oval(torso, cuff, [0, neck + 0.01, 0.005], [W * 0.48, T * 0.07, D * 0.62]);
      oval(torso, t.under ?? ANCHOR.oat, [0, neck + 0.03, 0.03], [W * 0.36, T * 0.06, D * 0.5]);
      break;
    case 'turtleneck':
      rod(torso, cuff, [0, neck + 0.06, 0], [W * 0.38, T * 0.2, D * 0.55]);
      box(torso, cuff, [0, neck + 0.14, 0], [W * 0.8, 0.05, D * 1.15]);
      break;
    case 'cardigan':
      oval(torso, t.under ?? ANCHOR.oat, [0, T * 0.45, 0.03], [W * 0.62, T * 0.35, D * 0.96]);
      for (const side of [-1, 1])
        line(
          torso,
          panel,
          [
            [side * 0.03, neck, D * 0.72],
            [side * 0.07, T * 0.45, D * 1.02],
            [side * 0.05, 0.02, D * 1.05],
          ],
          0.022,
        );
      for (let i = 0; i < 4; i++)
        oval(torso, ANCHOR.brass, [0.065, T * (0.12 + i * 0.13), D * 1.06], [0.014, 0.014, 0.008]);
      oval(torso, cuff, [0, neck + 0.01, -0.01], [W * 0.55, T * 0.07, D * 0.62]);
      break;
    case 'coat': {
      const length = t.length ?? 0.7;
      // Wrap front, belt, and the skirt hung on the hips so legs swing inside it.
      line(
        torso,
        panel,
        [
          [-W * 0.6, neck - 0.02, D * 0.7],
          [-W * 0.05, T * 0.35, D * 1.03],
          [W * 0.45, -0.02, D * 0.98],
        ],
        0.014,
      );
      rod(torso, panel, [0, T * 0.1, 0], [W * 0.93, 0.05, D * 0.95]);
      box(torso, ANCHOR.brass, [W * 0.35, T * 0.1, D * 1.02], [0.04, 0.045, 0.02]);
      cone(
        rig.j.hips,
        t.color,
        [0, -f.thigh * length * 0.5 + 0.02, 0],
        [W * 1.1, f.thigh * length + 0.12, D * 1.25],
      );
      line(
        rig.j.hips,
        panel,
        [
          [W * 0.45, 0.04, D * 1.0],
          [W * 0.55, -f.thigh * length * 0.5, D * 1.15],
          [W * 0.62, -f.thigh * length + 0.03, D * 1.22],
        ],
        0.01,
      );
      break;
    }
    case 'puffer':
      oval(torso, t.under ?? ANCHOR.oat, [0, neck - 0.02, -0.05], [W * 0.75, T * 0.18, D * 0.85]);
      rod(torso, panel, [0, neck + 0.02, 0.01], [W * 0.56, T * 0.13, D * 0.7]);
      line(
        torso,
        ANCHOR.dark,
        [
          [0.02, 0.0, D * 1.08],
          [0.02, T * 0.4, D * 1.12],
          [0.015, neck, D * 0.75],
        ],
        0.006,
      );
      break;
  }
  if (t.badge !== false) emblem(torso, t.badge ?? [W * 0.42, T * 0.42, D * 1.02], 0.9);
  return { W, D };
}
/** An outer vest (quilted or technical) over the top. */
export function vest(
  rig: Rig,
  p: Paint,
  W: number,
  D: number,
  hardware: Paint = ANCHOR.brass,
  quilted = true,
) {
  const T = rig.frame.torso;
  const torso = rig.j.torso;
  oval(torso, p, [0, T * 0.33, 0], [W * 1.07, T * 0.5, D * 1.1]);
  rod(torso, p, [0, 0.0, 0], [W * 0.86, 0.07, D * 0.9]);
  for (const side of [-1, 1]) {
    // Armholes stay open; the knit sleeve shows.
    oval(torso, p, [side * W * 0.56, T * 0.66, 0], [W * 0.3, T * 0.08, D * 0.95]);
    box(torso, hardware, [side * W * 0.45, T * 0.2, D * 1.08], [0.05, 0.012, 0.012]);
  }
  line(
    torso,
    hardware,
    [
      [0.01, 0.0, D * 1.12],
      [0.015, T * 0.35, D * 1.15],
      [0.01, T * 0.72, D * 0.85],
    ],
    0.006,
  );
  if (quilted)
    for (let i = 1; i < 6; i++)
      line(
        torso,
        ANCHOR.dark,
        [
          [-W * 0.95, T * (0.04 + i * 0.12), D * 0.55],
          [0, T * (0.06 + i * 0.12), D * 1.12],
          [W * 0.95, T * (0.04 + i * 0.12), D * 0.55],
        ],
        0.003,
      );
}

export interface Sleeves {
  color: Paint;
  cuff: Paint;
  hand: Paint;
  /** Upper sleeve radius; balloon sleeves are wider at the forearm. */
  width?: number;
  balloon?: number;
  /** Fingers ('hand'), soft paws, or three-fingered bird hands. */
  kind?: 'hand' | 'paw' | 'claw' | 'block';
  /** The right sleeve's patch or lining colour. */
  patch?: Paint;
  /** Left forearm lining (asymmetric panel). */
  left?: Paint;
}
export function sleeves(rig: Rig, s: Sleeves) {
  const f = rig.frame;
  const w = s.width ?? 0.11;
  const balloon = s.balloon ?? 1;
  for (const [side, x] of rig.sides) {
    const arm = rig.j[`arm${x}`];
    const fore = rig.j[`fore${x}`];
    oval(
      arm,
      s.color,
      [side * 0.03, -f.upperArm * 0.48, 0],
      [w, f.upperArm * 0.64, w * 1.06],
      [0, 0, side * 0.1],
    );
    if (s.patch && side > 0)
      box(
        arm,
        s.patch,
        [side * (w * 0.75), -f.upperArm * 0.5, 0.01],
        [0.045, 0.13, w * 1.2],
        [0, 0, side * 0.1],
      );
    const sleeve = side < 0 && s.left ? s.left : s.color;
    oval(fore, sleeve, [0, -f.forearm * 0.36, 0], [w * balloon, f.forearm * 0.56, w * balloon * 1.03]);
    rod(fore, s.cuff, [0, -f.forearm * 0.76, 0], [w * 0.78, 0.07, w * 0.8]);
    hand(fore, f.forearm, side, s.hand, s.kind ?? 'hand');
  }
}
function hand(fore: Object3D, length: number, side: number, p: Paint, kind: NonNullable<Sleeves['kind']>) {
  const y = -length;
  if (kind === 'block') {
    box(fore, p, [0, y, 0.015], [0.1, 0.11, 0.08]);
    box(fore, p, [-side * 0.055, y + 0.02, 0.04], [0.04, 0.06, 0.04]);
    return;
  }
  oval(fore, p, [0, y, 0.018], [0.07, 0.08, 0.055]);
  oval(fore, p, [-side * 0.06, y + 0.025, 0.045], [0.024, 0.042, 0.03]);
  const fingers = kind === 'claw' ? 3 : kind === 'paw' ? 3 : 4;
  for (let i = 0; i < fingers; i++) {
    const x = (i - (fingers - 1) / 2) * (kind === 'hand' ? 0.021 : 0.028);
    if (kind === 'paw') oval(fore, p, [x, y - 0.06, 0.04], [0.016, 0.018, 0.016]);
    else
      line(
        fore,
        p,
        [
          [x, y - 0.03, 0.045],
          [x * 1.1, y - 0.07, 0.05],
          [x * 1.15, y - 0.09, 0.04],
        ],
        kind === 'claw' ? 0.009 : 0.011,
      );
  }
}

/** Cross-body strap from one shoulder to the opposite hip, with the bag at the end. */
export function strap(rig: Rig, p: Paint, W: number, D: number, from: -1 | 1 = 1) {
  const T = rig.frame.torso;
  line(
    rig.j.torso,
    p,
    [
      [from * W * 0.55, T * 0.74, D * 0.3],
      [from * W * 0.15, T * 0.55, D * 1.06],
      [-from * W * 0.5, T * 0.2, D * 1.04],
      [-from * W * 0.95, T * 0.02, D * 0.4],
    ],
    0.014,
  );
  line(
    rig.j.torso,
    p,
    [
      [from * W * 0.55, T * 0.74, D * 0.3],
      [from * W * 0.2, T * 0.5, -D * 1.02],
      [-from * W * 0.95, T * 0.02, -D * 0.2],
    ],
    0.014,
  );
}
