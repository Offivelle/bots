import { PURL } from '@offivelle/protocol';
import type { Group, Object3D } from 'three';
import {
  ANCHOR,
  bake,
  box,
  brows,
  cone,
  emblem,
  eyes,
  FRAMES,
  type Frame,
  front,
  glasses,
  joint,
  line,
  oval,
  type Paint,
  paint,
  props,
  type Rig,
  rod,
  type Shoes,
  skeleton,
  sleeves,
  smile,
  strap,
  top,
  trousers,
  type V3,
  vest,
} from './kit.ts';
import { makePurl } from './Purl.tsx';

/**
 * The Common Thread roster: one original character per department. Each shares the kit's
 * joints and garment construction; species changes the head and proportions only.
 * Design notes for every character live in docs/design/common-thread.md.
 */

interface Head {
  radius: V3;
  cy: number;
  skin: Paint;
  /** The eyes joint, relative to the head centre. */
  eyeY: number;
}
function start(frame: Frame, head: Head) {
  const rig = skeleton(frame, head.cy, head.eyeY);
  oval(rig.j.head, head.skin, [0, head.cy, 0], head.radius);
  const at = (x: number, y: number, out = 0) => front(head.radius, head.cy, x, y) + out;
  return { rig, at, eyeY: head.cy + head.eyeY };
}
function faceEyes(
  rig: Rig,
  at: (x: number, y: number, out?: number) => number,
  eyeY: number,
  e: { x: number; w: number; h: number; iris: Paint; look?: [number, number] },
) {
  eyes(rig, { ...e, z: at(e.x, eyeY) - e.w * 0.2 });
}
function neck(rig: Rig, p: Paint, r = 0.055, height = 0.16) {
  rod(rig.j.head, p, [0, -height / 2 + 0.02, -0.01], [r, height, r]);
}
function nose(rig: Rig, p: Paint, y: number, z: number, size = 1) {
  oval(rig.j.head, p, [0, y, z], [0.022 * size, 0.034 * size, 0.026 * size], [-0.25, 0, 0]);
  oval(rig.j.head, p, [0, y - 0.022 * size, z + 0.004], [0.03 * size, 0.017 * size, 0.022 * size]);
}
/** A small bag at the hip on a cross-body strap. */
function hipBag(rig: Rig, at: V3, size: V3, body: Paint, flap: Paint, clasp: Paint = ANCHOR.brass) {
  box(rig.j.hips, body, at, size);
  box(
    rig.j.hips,
    flap,
    [at[0], at[1] + size[1] * 0.28, at[2] + size[2] * 0.12],
    [size[0] * 1.02, size[1] * 0.5, size[2] * 0.8],
  );
  box(rig.j.hips, clasp, [at[0], at[1] + size[1] * 0.08, at[2] + size[2] * 0.53], [0.03, 0.03, 0.012]);
}
/** A tail of overlapping segments in two joints (it sways from the root and again from the middle). */
function tail(rig: Rig, segments: Array<[Paint, number, number]>, at: V3, lift: number) {
  const root = joint(rig.j.hips, 'tail', at);
  // Positive lift raises the tail, negative lets it hang towards the floor.
  root.rotation.x = lift;
  const split = Math.ceil(segments.length / 2);
  const first = segments.slice(0, split).reduce((s, [, l]) => s + l, 0);
  const tip = joint(root, 'tailTip', [0, 0, -first]);
  let z = 0;
  segments.forEach(([p, length, radius], i) => {
    const parent: Object3D = i < split ? root : tip;
    oval(parent, p, [0, 0, (i < split ? z : z + first) - length / 2], [radius, radius, length * 0.62]);
    z -= length;
  });
}

// ————— Iona · HR & People · tall human —————
function makeIona() {
  const skin = paint('#7b4b33', 'skin');
  const hair = paint('#2b1d17', 'fur');
  const saffron = paint('#d99a2b');
  const oat = paint('#e8dcc3', 'twill');
  const { rig, at, eyeY } = start(FRAMES.tall, { radius: [0.155, 0.195, 0.16], cy: 0.08, skin, eyeY: 0 });
  const h = rig.j.head;
  neck(rig, skin, 0.05, 0.18);
  // Hair cap with a sculptural curled bun.
  oval(h, hair, [0, 0.13, -0.035], [0.166, 0.165, 0.155]);
  oval(h, hair, [0, 0.265, -0.1], [0.1, 0.075, 0.095]);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    line(
      h,
      paint('#3d2a20', 'fur'),
      [
        [Math.cos(a) * 0.04, 0.27 + Math.sin(a) * 0.025, -0.1 + Math.sin(a) * 0.04],
        [Math.cos(a + 0.6) * 0.08, 0.275 + Math.sin(a + 0.6) * 0.04, -0.1 + Math.sin(a + 0.6) * 0.065],
        [Math.cos(a + 1.1) * 0.095, 0.26, -0.1 + Math.sin(a + 1.1) * 0.085],
      ],
      0.012,
    );
  }
  for (const side of [-1, 1]) {
    oval(h, skin, [side * 0.152, 0.07, -0.01], [0.022, 0.04, 0.025]);
    line(
      h,
      ANCHOR.brass,
      [
        [side * 0.16, 0.035, 0],
        [side * 0.168, 0.012, 0.005],
        [side * 0.16, -0.005, 0.002],
        [side * 0.152, 0.012, -0.004],
      ],
      0.004,
      true,
    );
  }
  faceEyes(rig, at, eyeY, { x: 0.06, w: 0.05, h: 0.058, iris: paint('#4a2c1c', 'gloss') });
  brows(rig, hair, 0.062, 0.15, at(0.06, 0.15) + 0.004, 0.035, 0.01);
  nose(rig, paint('#6c4029', 'skin'), 0.035, at(0, 0.03) + 0.004, 1);
  smile(rig, -0.04, at(0.01, -0.04) + 0.003, 0.035);
  glasses(rig, {
    shape: 'oval',
    frame: paint('#6b3b22', 'gloss'),
    x: 0.062,
    y: 0.083,
    z: at(0.06, 0.08) + 0.035,
    temple: 0.155,
    size: 0.78,
  });
  const { W, D } = top(rig, {
    style: 'cardigan',
    color: saffron,
    panel: paint('#c4861f'),
    cuff: ANCHOR.sage,
    under: paint('#efe4cf'),
    width: 0.25,
  });
  sleeves(rig, { color: saffron, cuff: ANCHOR.sage, hand: skin, width: 0.1, balloon: 1.2 });
  trousers(
    rig,
    { style: 'wide', color: oat, accent: paint('#d3c4a6', 'twill'), width: 0.15 },
    { upper: paint('#eee2ca', 'satin'), sole: ANCHOR.rubber, accent: ANCHOR.clay, style: 'runner' },
  );
  // Small woven notebook satchel.
  strap(rig, paint('#5a3c2a', 'satin'), W, D, 1);
  hipBag(rig, [-0.31, -0.02, 0.0], [0.07, 0.17, 0.2], paint('#c96642', 'rib'), paint('#eee2ca', 'rib'));
  props(rig, ANCHOR.clay);
  return bake(rig);
}

// ————— Ledger · Finance · compact otter —————
function makeLedger() {
  const fur = paint('#6e5240', 'fur');
  const cream = paint('#dcc6a6', 'fur');
  const moss = paint('#6f7f4f', 'rib');
  const { rig, at, eyeY } = start(FRAMES.compact, {
    radius: [0.255, 0.2, 0.21],
    cy: 0.0,
    skin: fur,
    eyeY: 0.05,
  });
  const h = rig.j.head;
  // Low, broad head: small round ears low on the sides, wide cream muzzle and whiskers.
  for (const side of [-1, 1]) {
    oval(h, fur, [side * 0.215, 0.11, -0.04], [0.055, 0.055, 0.035]);
    oval(h, paint('#4f3a2d', 'fur'), [side * 0.218, 0.11, -0.012], [0.032, 0.032, 0.012]);
    for (let i = 0; i < 3; i++)
      line(
        h,
        paint('#f1e6d2', 'gloss'),
        [
          [side * 0.1, -0.04 - i * 0.012, 0.2],
          [side * 0.19, -0.035 - i * 0.02, 0.2],
          [side * 0.26, -0.03 - i * 0.03, 0.17],
        ],
        0.0022,
      );
  }
  oval(h, cream, [0, -0.06, 0.13], [0.16, 0.1, 0.1]);
  oval(h, cream, [0, -0.11, 0.08], [0.17, 0.08, 0.13]);
  oval(h, ANCHOR.dark, [0, -0.015, 0.228], [0.04, 0.026, 0.024]);
  faceEyes(rig, at, eyeY, { x: 0.1, w: 0.062, h: 0.066, iris: paint('#3c2618', 'gloss') });
  brows(rig, paint('#4f3a2d', 'fur'), 0.1, 0.13, at(0.1, 0.13) + 0.004, 0.04, 0.011);
  smile(rig, -0.085, at(0.01, -0.085) + 0.045, 0.04);
  glasses(rig, {
    shape: 'round',
    frame: ANCHOR.brass,
    x: 0.1,
    y: 0.05,
    z: at(0.1, 0.05) + 0.035,
    temple: 0.235,
    size: 0.95,
  });
  const { W, D } = top(rig, {
    style: 'sweater',
    color: moss,
    cuff: moss,
    under: paint('#5f6e42', 'rib'),
    width: 0.3,
    badge: false,
  });
  vest(rig, paint('#2f3a3f', 'quilt'), W, D);
  emblem(rig.j.torso, [W * 0.45, rig.frame.torso * 0.45, D * 1.16], 0.85);
  sleeves(rig, { color: moss, cuff: paint('#eee2ca', 'rib'), hand: fur, kind: 'paw', width: 0.12 });
  trousers(
    rig,
    { style: 'pleated', color: paint('#e9dcc0', 'twill'), accent: paint('#cdbb98', 'twill') },
    { upper: ANCHOR.ink, sole: ANCHOR.rubber, accent: paint('#eee2ca', 'satin') },
  );
  // Narrow document pouch.
  strap(rig, paint('#5b3a26', 'satin'), W * 1.08, D * 1.1, -1);
  hipBag(rig, [0.32, 0.0, -0.02], [0.05, 0.22, 0.16], paint('#5b3a26', 'satin'), paint('#303c40', 'satin'));
  tail(
    rig,
    [
      [fur, 0.14, 0.085],
      [fur, 0.12, 0.07],
      [fur, 0.11, 0.05],
      [fur, 0.1, 0.03],
    ],
    [0, -0.07, -0.13],
    -0.9,
  );
  props(rig);
  return bake(rig);
}

// ————— Sable · Legal & Compliance · mature human —————
function makeSable() {
  const skin = paint('#e3c3a8', 'skin');
  const silver = paint('#c9ccd0', 'fur');
  const aubergine = paint('#5b3550', 'twill');
  const { rig, at, eyeY } = start(FRAMES.standard, { radius: [0.16, 0.2, 0.165], cy: 0.07, skin, eyeY: 0.0 });
  const h = rig.j.head;
  neck(rig, skin, 0.05, 0.16);
  // Angular jaw; long silver hair with a side part, longer on the right.
  box(h, skin, [0, -0.06, 0.0], [0.24, 0.12, 0.22]);
  oval(h, silver, [0.02, 0.135, -0.03], [0.17, 0.155, 0.16]);
  oval(h, silver, [-0.13, 0.03, -0.03], [0.055, 0.2, 0.12], [0, 0, -0.08]);
  oval(h, silver, [0.14, -0.02, -0.03], [0.06, 0.25, 0.125], [0, 0, 0.1]);
  oval(h, silver, [0, -0.03, -0.11], [0.15, 0.24, 0.08]);
  line(
    h,
    paint('#9ea2a8', 'fur'),
    [
      [-0.06, 0.29, 0.02],
      [-0.055, 0.25, 0.1],
      [-0.04, 0.2, 0.13],
    ],
    0.004,
  );
  oval(h, silver, [0.06, 0.2, 0.08], [0.11, 0.06, 0.07], [0.3, 0, -0.35]);
  faceEyes(rig, at, eyeY, { x: 0.06, w: 0.046, h: 0.048, iris: paint('#5b6d78', 'gloss') });
  brows(rig, paint('#a9adb3', 'fur'), 0.062, 0.13, at(0.06, 0.13) + 0.004, 0.034, 0.008);
  nose(rig, paint('#d2ad92', 'skin'), -0.01, at(0, -0.01) + 0.006, 1.1);
  smile(rig, -0.08, 0.12, 0.032);
  // Low brass spectacles.
  glasses(rig, {
    shape: 'narrow',
    frame: ANCHOR.brass,
    x: 0.06,
    y: 0.045,
    z: at(0.06, 0.045) + 0.035,
    temple: 0.16,
    size: 0.72,
  });
  const { W, D } = top(rig, {
    style: 'coat',
    color: aubergine,
    panel: paint('#3f2438', 'twill'),
    under: paint('#3b3f44', 'knit'),
    width: 0.28,
    length: 0.78,
    badge: [0.14, 0.32, 0.215],
  });
  // Oat fleece collar and repaired seams.
  for (const side of [-1, 1])
    oval(
      rig.j.torso,
      paint('#eee2ca', 'fleece'),
      [side * 0.1, rig.frame.torso * 0.8, 0.02],
      [0.13, 0.07, 0.15],
      [0.4, 0, side * 0.5],
    );
  for (let i = 0; i < 4; i++)
    line(
      rig.j.torso,
      ANCHOR.clay,
      [
        [-0.2 + i * 0.02, 0.18, D * 0.95],
        [-0.185 + i * 0.02, 0.23, D * 0.97],
      ],
      0.003,
    );
  sleeves(rig, { color: aubergine, cuff: paint('#eee2ca', 'fleece'), hand: skin, width: 0.11 });
  trousers(
    rig,
    { style: 'denim', color: paint('#3b3f44', 'denim'), accent: paint('#c96642', 'twill') },
    { upper: ANCHOR.ink, sole: paint('#eee2ca', 'satin'), accent: paint('#5b3550', 'satin'), style: 'boot' },
  );
  // Document case on a strap.
  strap(rig, paint('#7a4a2e', 'satin'), W, D * 1.2, -1);
  hipBag(rig, [0.33, -0.04, -0.02], [0.06, 0.24, 0.3], paint('#7a4a2e', 'satin'), paint('#5d3622', 'satin'));
  props(rig, ANCHOR.clay);
  return bake(rig);
}

// ————— Rivet · Engineering · compact rock creature —————
function makeRivet() {
  const stone = paint('#8e8a82', 'stone');
  const face = paint('#aaa499', 'stone');
  const blue = paint('#6f8fae');
  const rig = skeleton(FRAMES.compact, 0.03, 0.04);
  const h = rig.j.head;
  // Square soft face with a heavy brow and short ears; a small quartz cluster on top.
  box(h, stone, [0, 0.03, -0.01], [0.46, 0.42, 0.4]);
  box(h, face, [0, 0.0, 0.15], [0.36, 0.3, 0.12]);
  box(h, stone, [0, 0.15, 0.17], [0.38, 0.07, 0.1], [0.15, 0, 0]);
  for (const side of [-1, 1]) {
    box(h, stone, [side * 0.2, 0.25, -0.05], [0.09, 0.08, 0.09], [0, 0, side * 0.3]);
    oval(h, paint('#7c776f', 'stone'), [side * 0.12, -0.08, 0.2], [0.05, 0.03, 0.02]);
  }
  for (const [x, z, s] of [
    [0.04, -0.05, 1],
    [-0.04, 0.0, 0.7],
    [0.0, -0.11, 0.6],
  ] as const)
    cone(h, paint('#dfe7e8', 'ceramic'), [x, 0.27 + 0.04 * s, z], [0.022 * s, 0.11 * s, 0.022 * s]);
  eyes(rig, { x: 0.095, w: 0.066, h: 0.068, iris: paint('#c48a3a', 'gloss'), z: 0.19 });
  smile(rig, -0.08, 0.215, 0.05);
  oval(h, paint('#7c776f', 'stone'), [0, -0.02, 0.225], [0.035, 0.028, 0.03]);
  glasses(rig, {
    shape: 'goggle',
    frame: paint('#9fb3a0', 'satin'),
    x: 0.095,
    y: 0.07,
    z: 0.245,
    temple: 0.235,
    size: 1.0,
  });
  const { W, D } = top(rig, {
    style: 'hoodie',
    color: blue,
    panel: paint('#5d7c9b'),
    cuff: paint('#5d7c9b', 'rib'),
    width: 0.34,
  });
  sleeves(rig, {
    color: blue,
    cuff: paint('#5d7c9b', 'rib'),
    hand: stone,
    kind: 'block',
    width: 0.13,
    balloon: 1.1,
    patch: ANCHOR.clay,
  });
  trousers(
    rig,
    { style: 'cargo', color: ANCHOR.ink, accent: paint('#4a5560', 'twill'), width: 0.165 },
    { upper: paint('#4a5560', 'satin'), sole: ANCHOR.rubber, accent: ANCHOR.clay },
  );
  // Hardware sling with a wrench.
  strap(rig, paint('#2b3236', 'satin'), W, D, 1);
  hipBag(rig, [-0.33, 0.02, -0.02], [0.07, 0.15, 0.2], paint('#4a5560', 'twill'), ANCHOR.clay);
  rod(rig.j.hips, paint('#b9bec2', 'metal'), [-0.35, 0.14, 0.02], [0.012, 0.16, 0.012]);
  props(rig);
  return bake(rig);
}

// ————— Pivot · Product · standard human —————
function makePivot() {
  const skin = paint('#c49572', 'skin');
  const hair = paint('#3a2a22', 'fur');
  const { rig, at, eyeY } = start(FRAMES.standard, {
    radius: [0.16, 0.19, 0.165],
    cy: 0.07,
    skin,
    eyeY: 0.0,
  });
  const h = rig.j.head;
  neck(rig, skin, 0.05, 0.16);
  // Angular bob with a blunt fringe.
  oval(h, hair, [0, 0.125, -0.025], [0.172, 0.165, 0.165]);
  for (const side of [-1, 1])
    oval(h, hair, [side * 0.135, 0.0, -0.02], [0.055, 0.17, 0.15], [0, 0, side * 0.05]);
  oval(h, hair, [0, -0.01, -0.09], [0.165, 0.17, 0.1]);
  // Blunt, slightly angled fringe.
  oval(h, hair, [-0.02, 0.19, 0.09], [0.15, 0.045, 0.085], [0.55, 0, 0.1]);
  faceEyes(rig, at, eyeY, {
    x: 0.058,
    w: 0.048,
    h: 0.054,
    iris: paint('#3c2a1f', 'gloss'),
    look: [0.006, 0],
  });
  brows(rig, hair, 0.06, 0.135, at(0.06, 0.135) + 0.004, 0.034, 0.009);
  nose(rig, paint('#b07f5d', 'skin'), -0.01, at(0, -0.01) + 0.004, 1);
  smile(rig, -0.07, at(0.01, -0.07) + 0.005, 0.034);
  const { W, D } = top(rig, {
    style: 'tee',
    color: paint('#efe4cf'),
    cuff: paint('#efe4cf', 'rib'),
    width: 0.27,
    badge: false,
  });
  vest(rig, paint('#8fa38a', 'twill'), W, D, paint('#c8ccd0', 'metal'), false);
  emblem(rig.j.torso, [-W * 0.5, rig.frame.torso * 0.5, D * 1.14], 0.85);
  for (const side of [-1, 1])
    box(
      rig.j.torso,
      paint('#7c9077', 'twill'),
      [side * W * 0.55, rig.frame.torso * 0.28, D * 1.08],
      [0.11, 0.12, 0.03],
    );
  // Long arms in the oat tee.
  sleeves(rig, { color: paint('#efe4cf'), cuff: paint('#efe4cf', 'rib'), hand: skin, width: 0.1 });
  trousers(
    rig,
    { style: 'wide', color: paint('#2e3a4a', 'denim'), accent: paint('#d0c2a0', 'twill'), width: 0.165 },
    { upper: paint('#eee2ca', 'satin'), sole: paint('#cfe6e2', 'gloss'), accent: ANCHOR.sage },
  );
  // Tablet folio at the hip.
  box(rig.j.hips, paint('#303c40', 'satin'), [-0.31, 0.0, -0.02], [0.025, 0.26, 0.2]);
  box(rig.j.hips, ANCHOR.sage, [-0.325, 0.0, -0.02], [0.006, 0.24, 0.18]);
  props(rig);
  return bake(rig);
}

// ————— Vellum · Design & Creative · masked figure —————
function makeVellum() {
  const hood = paint('#3d4a5a');
  const mask = paint('#f2ede4', 'ceramic');
  const oat = paint('#eee2ca', 'quilt');
  const rig = skeleton(FRAMES.standard, 0.07, 0.02);
  const h = rig.j.head;
  oval(h, hood, [0, 0.07, -0.01], [0.175, 0.2, 0.175]);
  neck(rig, hood, 0.06, 0.16);
  oval(h, mask, [0, 0.07, 0.07], [0.15, 0.175, 0.12]);
  // Two short folded fabric fins.
  for (const side of [-1, 1]) {
    box(h, ANCHOR.clay, [side * 0.1, 0.27, -0.02], [0.05, 0.12, 0.09], [0, 0, -side * 0.35]);
    box(h, paint('#5b7aa6', 'twill'), [side * 0.15, 0.33, -0.02], [0.05, 0.08, 0.08], [0, 0, -side * 1.1]);
  }
  // Offset ceramic inlays as eyes (on the blinking joint).
  for (const [x, y] of [
    [-0.058, -0.004],
    [0.062, 0.016],
  ] as const) {
    oval(rig.j.eyes, ANCHOR.dark, [x, y, 0.175], [0.046, 0.05, 0.02]);
    oval(rig.j.eyes, paint('#2e4a6b', 'ceramic'), [x, y, 0.182], [0.038, 0.042, 0.02]);
    oval(rig.j.eyes, ANCHOR.eye, [x - 0.012, y + 0.014, 0.199], [0.009, 0.01, 0.004]);
  }
  line(
    h,
    paint('#c96642', 'ceramic'),
    [
      [-0.03, -0.01, 0.181],
      [0.005, -0.02, 0.183],
      [0.04, -0.008, 0.18],
    ],
    0.004,
  );
  emblem(h, [0.07, 0.15, 0.166], 0.6, ANCHOR.clay, paint('#5b7aa6', 'ceramic'));
  const { W, D } = top(rig, {
    style: 'puffer',
    color: oat,
    panel: paint('#e2d4b6', 'quilt'),
    cuff: ANCHOR.clay,
    under: paint('#3d4a5a'),
    width: 0.32,
  });
  sleeves(rig, { color: oat, cuff: ANCHOR.clay, hand: hood, width: 0.115, balloon: 1.12 });
  const legs = paint('#d9cdb5', 'twill');
  trousers(
    rig,
    { style: 'wide', color: legs, accent: paint('#c3b597', 'twill'), width: 0.16 },
    { upper: ANCHOR.clay, sole: ANCHOR.rubber, accent: paint('#eee2ca', 'satin') },
  );
  // Original brush-loop artwork on the trousers.
  const f = rig.frame;
  const thigh: V3 = [0.16, f.thigh * 0.68, 0.16 * 1.04];
  for (const [s, p] of [
    ['L', ANCHOR.clay],
    ['R', paint('#5b7aa6', 'twill')],
  ] as const) {
    const pts: Array<[number, number]> = [
      [-0.09, -0.1],
      [0.02, -0.15],
      [0.09, -0.25],
      [-0.02, -0.31],
      [-0.08, -0.22],
    ];
    line(
      rig.j[`leg${s}`],
      p,
      pts.map(([x, y]) => [x, y, front(thigh, -f.thigh * 0.47, x, y) + 0.004] as V3),
      0.008,
    );
  }
  // Detachable art pouch with brushes.
  strap(rig, paint('#5b7aa6', 'satin'), W, D, 1);
  hipBag(rig, [-0.33, 0.0, -0.02], [0.07, 0.16, 0.19], paint('#5b7aa6', 'twill'), ANCHOR.clay);
  for (const x of [-0.02, 0.02])
    rod(rig.j.hips, paint('#b88a5a', 'satin'), [-0.34, 0.13, -0.02 + x], [0.008, 0.12, 0.008]);
  props(rig, paint('#5b7aa6'));
  return bake(rig);
}

// ————— Mica · Marketing & Content · compact human, big head —————
function makeMica() {
  const skin = paint('#b67a52', 'skin');
  const hair = paint('#2a1c16', 'fur');
  const red = paint('#d6452e');
  const { rig, at, eyeY } = start(FRAMES.compact, { radius: [0.215, 0.23, 0.2], cy: 0.05, skin, eyeY: 0.0 });
  const h = rig.j.head;
  neck(rig, skin, 0.055, 0.12);
  // Cropped curls.
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const ring = i % 3;
    const y = 0.2 + ring * 0.035;
    const r = 0.19 - ring * 0.05;
    oval(h, hair, [Math.cos(a) * r, y, Math.sin(a) * r * 0.9 - 0.04], [0.06, 0.05, 0.06]);
  }
  oval(h, hair, [0, 0.16, -0.06], [0.205, 0.15, 0.17]);
  for (const side of [-1, 1]) oval(h, skin, [side * 0.21, 0.04, -0.01], [0.028, 0.045, 0.03]);
  faceEyes(rig, at, eyeY, {
    x: 0.085,
    w: 0.068,
    h: 0.078,
    iris: paint('#3a2416', 'gloss'),
    look: [0, 0.004],
  });
  brows(rig, hair, 0.088, 0.145, at(0.088, 0.145) + 0.004, 0.045, 0.012);
  nose(rig, paint('#a06a45', 'skin'), -0.03, at(0, -0.03) + 0.004, 1.05);
  smile(rig, -0.1, at(0.01, -0.1) + 0.004, 0.045);
  glasses(rig, {
    shape: 'square',
    frame: ANCHOR.ink,
    x: 0.088,
    y: 0.05,
    z: at(0.088, 0.05) + 0.035,
    temple: 0.21,
    size: 1.0,
  });
  const { W, D } = top(rig, {
    style: 'sweater',
    color: red,
    cuff: paint('#eee2ca', 'rib'),
    under: red,
    width: 0.3,
    badge: [-0.15, 0.2, 0.2],
  });
  // Asymmetric embroidered scarf: one tail long, one short.
  const T = rig.frame.torso;
  const scarf = paint('#eee2ca', 'knit');
  // Wrapped once round the neck, one long tail and one short.
  line(
    rig.j.torso,
    scarf,
    Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2;
      return [Math.cos(a) * W * 0.5, T * 0.82 + Math.sin(a * 2) * 0.01, Math.sin(a) * D * 0.72] as V3;
    }),
    0.045,
    true,
  );
  for (const [x, y, z, sx, sy] of [
    [0.1, 0.72, 1.0, 0.06, 0.07],
    [0.11, 0.6, 1.08, 0.058, 0.07],
    [0.12, 0.48, 1.1, 0.056, 0.07],
    [-0.08, 0.72, 0.98, 0.05, 0.06],
  ] as const)
    oval(rig.j.torso, scarf, [x, T * y, D * z], [sx, sy, 0.025], [0.15, 0, x > 0 ? 0.08 : -0.15]);
  for (let i = 0; i < 3; i++)
    line(
      rig.j.torso,
      i % 2 ? ANCHOR.sage : ANCHOR.clay,
      [
        [0.08, T * (0.46 + i * 0.07), D * 1.1 + 0.022],
        [0.115, T * (0.48 + i * 0.07), D * 1.1 + 0.026],
        [0.15, T * (0.46 + i * 0.07), D * 1.1 + 0.02],
      ],
      0.005,
    );
  sleeves(rig, { color: red, cuff: paint('#eee2ca', 'rib'), hand: skin, width: 0.12, balloon: 1.1 });
  trousers(
    rig,
    {
      style: 'culottes',
      color: paint('#f1e8d6', 'fleece'),
      accent: paint('#e3d6bd', 'fleece'),
      ankle: skin,
      width: 0.15,
    },
    {
      upper: ANCHOR.clay,
      sole: paint('#eee2ca', 'satin'),
      accent: paint('#eee2ca', 'satin'),
      style: 'runner',
    },
  );
  props(rig, paint('#d6452e'));
  return bake(rig);
}

// ————— Fenn · Sales & Support · long-muzzled hound —————
function makeFenn() {
  const fur = paint('#efe7da', 'fur');
  const tan = paint('#c39a6c', 'fur');
  const citron = paint('#c9c66a');
  const { rig, at, eyeY } = start(FRAMES.standard, {
    radius: [0.165, 0.175, 0.17],
    cy: 0.06,
    skin: fur,
    eyeY: 0.02,
  });
  const h = rig.j.head;
  neck(rig, fur, 0.045, 0.16);
  // Long muzzle, black nose, one ear folded over and one hanging.
  oval(h, fur, [0, -0.02, 0.16], [0.095, 0.08, 0.15]);
  oval(h, fur, [0, -0.06, 0.15], [0.085, 0.05, 0.13]);
  oval(h, ANCHOR.dark, [0, 0.005, 0.305], [0.04, 0.03, 0.03]);
  oval(h, tan, [0.08, 0.17, 0.07], [0.06, 0.05, 0.07]);
  const earL = joint(h, 'earL', [-0.14, 0.15, -0.02]);
  oval(earL, tan, [-0.03, -0.13, 0], [0.05, 0.16, 0.08], [0, 0, 0.12]);
  const earR = joint(h, 'earR', [0.14, 0.15, -0.02]);
  oval(earR, tan, [0.06, 0.03, 0.02], [0.05, 0.13, 0.08], [0.2, 0, -1.25]);
  faceEyes(rig, at, eyeY, { x: 0.07, w: 0.05, h: 0.056, iris: paint('#5a3a22', 'gloss') });
  brows(rig, tan, 0.072, 0.15, at(0.072, 0.15) + 0.004, 0.032, 0.011);
  smile(rig, -0.085, 0.268, 0.035);
  // Clay collar with a brass tag.
  line(
    h,
    ANCHOR.clay,
    [
      [-0.06, -0.1, 0.05],
      [0, -0.12, 0.07],
      [0.06, -0.1, 0.05],
      [0, -0.08, -0.06],
    ],
    0.012,
    true,
  );
  oval(h, ANCHOR.brass, [0, -0.15, 0.075], [0.025, 0.025, 0.006]);
  const { W, D } = top(rig, {
    style: 'hoodie',
    color: citron,
    panel: paint('#b3ae55'),
    cuff: paint('#b3ae55', 'rib'),
    width: 0.3,
  });
  sleeves(rig, { color: citron, cuff: paint('#b3ae55', 'rib'), hand: fur, kind: 'paw', width: 0.115 });
  trousers(
    rig,
    { style: 'cargo', color: paint('#6b6f45', 'twill'), accent: paint('#5a5d3a', 'twill') },
    { upper: paint('#eee2ca', 'satin'), sole: ANCHOR.rubber, accent: ANCHOR.clay },
  );
  // Messenger bag.
  strap(rig, paint('#4d5034', 'satin'), W, D, 1);
  hipBag(rig, [-0.33, -0.05, -0.04], [0.1, 0.24, 0.3], paint('#4d5034', 'twill'), paint('#3d4029', 'twill'));
  tail(
    rig,
    [
      [fur, 0.1, 0.035],
      [fur, 0.1, 0.03],
      [tan, 0.1, 0.022],
    ],
    [0, -0.04, -0.15],
    0.7,
  );
  props(rig, paint('#c9c66a'));
  return bake(rig);
}

// ————— Tack · Operations · russet bird —————
function makeTack() {
  const russet = paint('#b0573a', 'feather');
  const belly = paint('#efd9bd', 'feather');
  const amber = paint('#e0a03c', 'satin');
  const rust = paint('#b4502f', 'quilt');
  const { rig, at, eyeY } = start(FRAMES.standard, {
    radius: [0.17, 0.17, 0.17],
    cy: 0.06,
    skin: russet,
    eyeY: 0.03,
  });
  const h = rig.j.head;
  neck(rig, russet, 0.05, 0.14);
  oval(h, belly, [0, 0.0, 0.08], [0.12, 0.11, 0.1]);
  // Beak.
  cone(h, amber, [0, 0.03, 0.2], [0.05, 0.11, 0.04], [Math.PI / 2, 0, 0]);
  cone(h, paint('#c98a2c', 'satin'), [0, 0.0, 0.19], [0.035, 0.08, 0.03], [Math.PI / 2 + 0.2, 0, 0]);
  // Three swept head feathers.
  for (let i = 0; i < 3; i++)
    line(
      h,
      i === 1 ? paint('#7a3523', 'feather') : russet,
      [
        [(i - 1) * 0.03, 0.22, 0.04],
        [(i - 1) * 0.045, 0.3, -0.04],
        [(i - 1) * 0.06, 0.32 - i * 0.02, -0.16],
      ],
      0.018,
    );
  faceEyes(rig, at, eyeY, { x: 0.08, w: 0.055, h: 0.06, iris: paint('#2a1a10', 'gloss') });
  brows(rig, paint('#7a3523', 'feather'), 0.08, 0.165, at(0.08, 0.165) + 0.004, 0.035, 0.012);
  glasses(rig, {
    shape: 'round',
    frame: paint('#8fa38a', 'satin'),
    x: 0.08,
    y: 0.09,
    z: at(0.08, 0.09) + 0.035,
    temple: 0.165,
    size: 0.95,
  });
  const { D } = top(rig, {
    style: 'puffer',
    color: rust,
    panel: paint('#9a4227', 'quilt'),
    cuff: paint('#efe4cf', 'rib'),
    under: paint('#efe4cf', 'fleece'),
    width: 0.33,
  });
  // Phone lanyard.
  line(
    rig.j.torso,
    ANCHOR.sage,
    [
      [-0.08, rig.frame.torso * 0.8, D * 0.6],
      [-0.07, rig.frame.torso * 0.5, D * 1.17],
      [0.0, rig.frame.torso * 0.3, D * 1.2],
      [0.07, rig.frame.torso * 0.5, D * 1.17],
      [0.08, rig.frame.torso * 0.8, D * 0.6],
    ],
    0.006,
  );
  box(rig.j.torso, ANCHOR.brass, [0, rig.frame.torso * 0.29, D * 1.2], [0.02, 0.03, 0.012]);
  sleeves(rig, {
    color: rust,
    cuff: paint('#efe4cf', 'rib'),
    hand: amber,
    kind: 'claw',
    width: 0.125,
    balloon: 1.15,
  });
  trousers(
    rig,
    { style: 'shorts', color: ANCHOR.ink, accent: paint('#26313a', 'twill'), ankle: amber },
    { upper: paint('#eee2ca', 'satin'), sole: paint('#eee2ca', 'satin'), accent: ANCHOR.clay },
  );
  props(rig, ANCHOR.sage);
  return bake(rig, { bob: true });
}

// ————— Orin · Research · older bearded human —————
function makeOrin() {
  const skin = paint('#dca88d', 'skin');
  const white = paint('#ece8e0', 'fleece');
  const wine = paint('#8a4a52', 'twill');
  const { rig, at, eyeY } = start(FRAMES.standard, {
    radius: [0.165, 0.19, 0.165],
    cy: 0.06,
    skin,
    eyeY: 0.0,
  });
  const h = rig.j.head;
  neck(rig, skin, 0.055, 0.14);
  // Knit cap with a folded brim.
  oval(h, paint('#7a3a45', 'rib'), [0, 0.18, -0.02], [0.172, 0.14, 0.17]);
  rod(h, paint('#6a2f3a', 'rib'), [0, 0.16, -0.015], [0.176, 0.055, 0.172], [-0.15, 0, 0]);
  oval(h, paint('#7a3a45', 'rib'), [0, 0.32, -0.04], [0.04, 0.03, 0.04]);
  for (const side of [-1, 1]) oval(h, skin, [side * 0.165, 0.04, -0.01], [0.03, 0.045, 0.03]);
  // Short white beard and moustache.
  oval(h, white, [0, -0.1, 0.07], [0.15, 0.1, 0.12]);
  for (const side of [-1, 1]) oval(h, white, [side * 0.12, -0.04, 0.05], [0.05, 0.1, 0.09]);
  oval(h, white, [0, -0.05, 0.16], [0.07, 0.025, 0.03]);
  faceEyes(rig, at, eyeY, { x: 0.06, w: 0.044, h: 0.044, iris: paint('#4b5c6a', 'gloss') });
  brows(rig, white, 0.064, 0.115, at(0.064, 0.115) + 0.006, 0.04, 0.016);
  // Broad nose.
  nose(rig, paint('#cf917a', 'skin'), -0.005, at(0, -0.005) + 0.006, 1.45);
  glasses(rig, {
    shape: 'narrow',
    frame: ANCHOR.brass,
    x: 0.06,
    y: 0.035,
    z: at(0.06, 0.035) + 0.035,
    temple: 0.165,
    size: 0.7,
  });
  const { W, D } = top(rig, {
    style: 'coat',
    color: wine,
    panel: paint('#2f3a42', 'twill'),
    under: paint('#2f3a42', 'knit'),
    width: 0.29,
    length: 0.85,
    badge: [-0.14, 0.3, 0.22],
  });
  // Shearling trim at the collar, and an ink layer underneath at the hem.
  for (const side of [-1, 1])
    oval(
      rig.j.torso,
      paint('#eee2ca', 'fleece'),
      [side * 0.11, rig.frame.torso * 0.78, 0.03],
      [0.12, 0.08, 0.15],
      [0.3, 0, side * 0.6],
    );
  sleeves(rig, {
    color: wine,
    cuff: paint('#eee2ca', 'fleece'),
    hand: skin,
    width: 0.115,
    left: paint('#7d424a', 'twill'),
  });
  trousers(
    rig,
    { style: 'denim', color: paint('#4f6680', 'denim'), accent: paint('#d8c69a', 'twill') },
    {
      upper: paint('#6b4a32', 'satin'),
      sole: paint('#2a2a2a', 'satin'),
      accent: paint('#8a6440', 'satin'),
      style: 'boot',
    },
  );
  // Notebook belt.
  rod(rig.j.hips, paint('#5a3c2a', 'satin'), [0, 0.06, 0], [W * 0.93, 0.04, D * 0.97]);
  box(rig.j.hips, paint('#eee2ca', 'satin'), [0.28, 0.0, 0.08], [0.05, 0.16, 0.12]);
  box(rig.j.hips, ANCHOR.clay, [0.285, 0.0, 0.08], [0.052, 0.025, 0.124]);
  props(rig);
  return bake(rig);
}

// ————— Lilt · Data & Analytics · long-tailed civet —————
function makeLilt() {
  const fur = paint('#a08a9a', 'fur');
  const dark = paint('#5e4b5a', 'fur');
  const pale = paint('#e3d6dc', 'fur');
  const oat = paint('#ebdfc8', 'rib');
  const { rig, at, eyeY } = start(FRAMES.tall, {
    radius: [0.15, 0.155, 0.165],
    cy: 0.06,
    skin: fur,
    eyeY: 0.02,
  });
  const h = rig.j.head;
  neck(rig, fur, 0.045, 0.18);
  // Pointed muzzle, mask markings and rounded ears.
  oval(h, pale, [0, -0.04, 0.12], [0.09, 0.07, 0.1]);
  oval(h, ANCHOR.dark, [0, -0.02, 0.215], [0.026, 0.02, 0.02]);
  for (const side of [-1, 1]) {
    oval(h, dark, [side * 0.07, 0.08, 0.115], [0.065, 0.045, 0.06], [0, 0, side * 0.3]);
    const ear = joint(h, side < 0 ? 'earL' : 'earR', [side * 0.11, 0.17, -0.02]);
    oval(ear, fur, [side * 0.02, 0.04, 0], [0.065, 0.065, 0.03]);
    oval(ear, pale, [side * 0.02, 0.04, 0.02], [0.04, 0.04, 0.012]);
  }
  line(
    h,
    dark,
    [
      [0, 0.2, 0.08],
      [0, 0.22, -0.02],
      [0, 0.18, -0.12],
    ],
    0.02,
  );
  faceEyes(rig, at, eyeY, { x: 0.068, w: 0.05, h: 0.054, iris: paint('#8a8a3a', 'gloss') });
  smile(rig, -0.07, 0.212, 0.03);
  glasses(rig, {
    shape: 'narrow',
    frame: ANCHOR.ink,
    x: 0.068,
    y: 0.085,
    z: at(0.068, 0.085) + 0.035,
    temple: 0.15,
    size: 0.85,
  });
  const { D } = top(rig, { style: 'turtleneck', color: oat, cuff: oat, width: 0.24 });
  // Brass pendant.
  line(
    rig.j.torso,
    ANCHOR.brass,
    [
      [-0.07, rig.frame.torso * 0.88, D * 0.75],
      [0, rig.frame.torso * 0.62, D * 1.05],
      [0.07, rig.frame.torso * 0.88, D * 0.75],
    ],
    0.003,
  );
  oval(rig.j.torso, ANCHOR.brass, [0, rig.frame.torso * 0.6, D * 1.05], [0.022, 0.03, 0.008]);
  sleeves(rig, { color: oat, cuff: oat, hand: fur, kind: 'paw', width: 0.1 });
  trousers(
    rig,
    { style: 'wide', color: paint('#3a3d42', 'twill'), accent: paint('#2c2f33', 'twill'), width: 0.13 },
    {
      upper: paint('#3a3d42', 'satin'),
      sole: paint('#eee2ca', 'satin'),
      accent: paint('#eee2ca', 'satin'),
      style: 'runner',
    },
  );
  // Long ringed tail.
  tail(
    rig,
    [
      [fur, 0.14, 0.05],
      [dark, 0.12, 0.048],
      [fur, 0.12, 0.044],
      [dark, 0.12, 0.04],
      [fur, 0.1, 0.034],
      [dark, 0.08, 0.026],
    ],
    [0, -0.05, -0.14],
    -0.7,
  );
  props(rig, ANCHOR.brass);
  return bake(rig);
}

// ————— Patch · IT & Security · folded-ear creature —————
function makePatch() {
  const fur = paint('#7f8f7a', 'fur');
  const deep = paint('#61705d', 'fur');
  const charcoal = paint('#3c4043');
  const { rig, at, eyeY } = start(FRAMES.compact, {
    radius: [0.25, 0.215, 0.205],
    cy: 0.02,
    skin: fur,
    eyeY: 0.03,
  });
  const h = rig.j.head;
  // Broad brow, folded ears and a soft muzzle.
  box(h, deep, [0, 0.13, 0.13], [0.36, 0.07, 0.12], [0.2, 0, 0]);
  oval(h, paint('#a3b09d', 'fur'), [0, -0.07, 0.15], [0.13, 0.08, 0.08]);
  oval(h, ANCHOR.dark, [0, -0.04, 0.225], [0.03, 0.022, 0.02]);
  for (const side of [-1, 1]) {
    const ear = joint(h, side < 0 ? 'earL' : 'earR', [side * 0.17, 0.17, 0.0]);
    oval(ear, fur, [side * 0.06, 0.0, 0.02], [0.1, 0.05, 0.08], [0.3, 0, side * -0.5]);
    oval(ear, deep, [side * 0.1, -0.03, 0.05], [0.05, 0.03, 0.05], [0.3, 0, side * -0.5]);
  }
  faceEyes(rig, at, eyeY, { x: 0.1, w: 0.066, h: 0.068, iris: paint('#3b2b20', 'gloss'), look: [-0.004, 0] });
  smile(rig, -0.125, 0.21, 0.04);
  glasses(rig, {
    shape: 'wrap',
    frame: ANCHOR.dark,
    x: 0.1,
    y: 0.05,
    z: at(0.1, 0.05) + 0.02,
    temple: 0.24,
    size: 1.0,
  });
  const { D } = top(rig, {
    style: 'sweatshirt',
    color: charcoal,
    cuff: paint('#2e3134', 'rib'),
    under: charcoal,
    width: 0.34,
  });
  sleeves(rig, {
    color: charcoal,
    cuff: paint('#2e3134', 'rib'),
    hand: fur,
    kind: 'paw',
    width: 0.13,
    balloon: 1.1,
  });
  const shoes: Shoes = { upper: charcoal, sole: ANCHOR.rubber, accent: paint('#eee2ca', 'satin') };
  trousers(
    rig,
    { style: 'cargo', color: paint('#8a9e83', 'twill'), accent: paint('#73886d', 'twill') },
    shoes,
  );
  // Utility backpack with shoulder straps and brass buckles.
  const T = rig.frame.torso;
  box(rig.j.torso, ANCHOR.ink, [0, T * 0.4, -D * 1.25], [0.34, 0.4, 0.14]);
  box(rig.j.torso, ANCHOR.sage, [0, T * 0.3, -D * 1.42], [0.26, 0.16, 0.06]);
  box(rig.j.torso, ANCHOR.clay, [0, T * 0.58, -D * 1.33], [0.3, 0.05, 0.12]);
  for (const side of [-1, 1]) {
    line(
      rig.j.torso,
      ANCHOR.ink,
      [
        [side * 0.1, T * 0.6, -D * 1.1],
        [side * 0.13, T * 0.82, 0],
        [side * 0.12, T * 0.6, D * 1.05],
        [side * 0.13, T * 0.2, D * 1.02],
      ],
      0.016,
    );
    box(rig.j.torso, ANCHOR.brass, [side * 0.12, T * 0.45, D * 1.08], [0.035, 0.025, 0.012]);
  }
  props(rig);
  return bake(rig);
}

const BUILDERS: Record<string, () => Group> = {
  [PURL]: makePurl,
  CommonThread_Iona: makeIona,
  CommonThread_Ledger: makeLedger,
  CommonThread_Sable: makeSable,
  CommonThread_Rivet: makeRivet,
  CommonThread_Pivot: makePivot,
  CommonThread_Vellum: makeVellum,
  CommonThread_Mica: makeMica,
  CommonThread_Fenn: makeFenn,
  CommonThread_Tack: makeTack,
  CommonThread_Orin: makeOrin,
  CommonThread_Lilt: makeLilt,
  CommonThread_Patch: makePatch,
};
export const builtCharacters = Object.keys(BUILDERS);
/** Builds a character template (once per skin; the caller caches it). Unknown skins fall back to Purl. */
export function buildCharacter(skin: string): Group {
  return (BUILDERS[skin] ?? makePurl)();
}
