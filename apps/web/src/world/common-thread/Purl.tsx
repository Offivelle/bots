import { ANCHOR, bake, box, emblem, FRAMES, line, oval, paint, props, type Rig, skeleton } from './kit.ts';

const P = {
  sage: paint('#91a38a'),
  sageDark: paint('#637b64'),
  cream: paint('#eee2ca'),
  clay: paint('#c96642', 'twill'),
  ink: paint('#303c40', 'twill'),
  fur: paint('#c8aa86', 'fur'),
  muzzle: paint('#e6ccb0', 'fur'),
  rose: paint('#bd8475', 'skin'),
  rubber: ANCHOR.rubber,
  dark: ANCHOR.dark,
  eye: paint('#fff2d9', 'gloss'),
  iris: paint('#76452e', 'gloss'),
  brass: ANCHOR.brass,
};
function shoe(parent: Rig['j']['shinL']) {
  box(parent, P.dark, [0, -0.3, 0.08], [0.25, 0.05, 0.43]);
  box(parent, P.rubber, [0, -0.27, 0.09], [0.265, 0.09, 0.45]);
  box(parent, P.clay, [0, -0.205, 0.065], [0.238, 0.115, 0.36]);
  box(parent, P.cream, [0, -0.19, 0.11], [0.216, 0.09, 0.32]);
  box(parent, P.sage, [0, -0.125, -0.025], [0.17, 0.085, 0.14]);
  for (let i = 0; i < 4; i++) {
    line(
      parent,
      P.rubber,
      [
        [-0.06, -0.135 - i * 0.009, 0.015 + i * 0.037],
        [0, -0.122 - i * 0.009, 0.025 + i * 0.037],
        [0.06, -0.135 - i * 0.009, 0.015 + i * 0.037],
      ],
      0.006,
    );
    for (const side of [-1, 1])
      box(parent, P.ink, [side * 0.126, -0.278, -0.045 + i * 0.078], [0.012, 0.025, 0.02]);
  }
  line(
    parent,
    P.cream,
    [
      [-0.119, -0.2, -0.07],
      [-0.122, -0.18, 0.02],
      [-0.116, -0.22, 0.16],
    ],
    0.006,
  );
}

/** The pilot character, hand-placed. Garment volumes hide the rigid joint transitions. +Z forward, metres. */
export function makePurl() {
  const rig = skeleton(FRAMES.compact, 0, 0.063);
  const { hips, torso, head, eyes } = rig.j;
  oval(hips, P.ink, [0, -0.015, 0], [0.25, 0.16, 0.165]);
  for (const [side, s] of rig.sides) {
    const leg = rig.j[`leg${s}`];
    oval(leg, P.ink, [0, -0.17, 0], [0.145, 0.245, 0.151]);
    box(leg, P.sageDark, [side * 0.104, -0.18, 0.055], [0.075, 0.155, 0.14]);
    box(leg, P.ink, [side * 0.11, -0.123, 0.062], [0.08, 0.045, 0.15]);
    oval(leg, P.brass, [side * 0.15, -0.13, 0.126], [0.012, 0.012, 0.006]);
    const shin = rig.j[`shin${s}`];
    oval(shin, P.ink, [0, -0.05, 0], [0.14, 0.18, 0.135]);
    box(shin, P.sageDark, [0, -0.145, 0], [0.22, 0.06, 0.19]);
    shoe(shin);
  }
  oval(torso, P.sage, [0, 0.225, 0], [0.315, 0.345, 0.22]);
  box(torso, P.sageDark, [0, -0.015, 0.008], [0.5, 0.08, 0.34]);
  oval(torso, P.cream, [0, 0.49, -0.055], [0.23, 0.13, 0.18]);
  oval(torso, P.sageDark, [0, 0.515, 0.005], [0.165, 0.073, 0.11]);
  // Asymmetric clay panel, curved pocket openings, contrasting seam and off-centre zip.
  box(torso, P.clay, [0.112, 0.2, 0.205], [0.205, 0.3, 0.032], [0, -0.1, -0.1]);
  box(torso, P.sageDark, [-0.09, 0.07, 0.215], [0.24, 0.14, 0.045], [0, 0, 0.07]);
  line(
    torso,
    P.cream,
    [
      [-0.21, 0.12, 0.235],
      [-0.15, 0.16, 0.24],
      [-0.13, 0.18, 0.232],
    ],
    0.006,
  );
  line(
    torso,
    P.cream,
    [
      [0.035, -0.01, 0.196],
      [0.014, 0.2, 0.245],
      [0.005, 0.43, 0.147],
    ],
    0.005,
  );
  box(torso, P.brass, [0.008, 0.32, 0.211], [0.017, 0.035, 0.013]);
  for (const [side, s] of rig.sides) {
    line(
      torso,
      P.cream,
      [
        [side * 0.09, 0.47, 0.13],
        [side * 0.1, 0.34, 0.23],
        [side * 0.115, 0.26, 0.235],
      ],
      0.009,
    );
    box(torso, P.brass, [side * 0.115, 0.255, 0.235], [0.017, 0.025, 0.016]);
    const arm = rig.j[`arm${s}`];
    oval(arm, P.sage, [side * 0.035, -0.105, 0], [0.153, 0.2, 0.164], [0, 0, side * 0.12]);
    const forearm = rig.j[`fore${s}`];
    oval(forearm, side < 0 ? P.sage : P.sageDark, [0, -0.1, 0], [0.143, 0.185, 0.15]);
    box(forearm, P.cream, [0, -0.225, 0], [0.19, 0.08, 0.19]);
    oval(forearm, P.fur, [0, -0.295, 0.018], [0.079, 0.085, 0.058]);
    oval(forearm, P.fur, [-side * 0.065, -0.268, 0.045], [0.026, 0.046, 0.032]);
    for (let i = 0; i < 3; i++)
      line(
        forearm,
        P.muzzle,
        [
          [-0.034 + i * 0.028, -0.305, 0.069],
          [-0.03 + i * 0.028, -0.34, 0.058],
        ],
        0.0025,
      );
  }
  emblem(torso, [0.14, 0.24, 0.231], 0.9, P.cream, P.brass);
  oval(head, P.fur, [0, 0.035, 0], [0.252, 0.245, 0.204]);
  // The eyes hang on their own joint (y = 0.063) so they can blink.
  const ey = -0.063;
  for (const side of [-1, 1]) {
    oval(head, P.fur, [side * 0.238, 0.205, -0.04], [0.115, 0.15, 0.064], [0, 0, -side * 0.35]);
    oval(head, P.rose, [side * 0.25, 0.215, 0.011], [0.071, 0.098, 0.023], [0, 0, -side * 0.35]);
    oval(head, P.muzzle, [side * 0.102, -0.068, 0.164], [0.13, 0.1, 0.1]);
    oval(eyes, P.eye, [side * 0.104, 0.063 + ey, 0.183], [0.083, 0.092, 0.047]);
    oval(eyes, P.iris, [side * 0.094, 0.062 + ey, 0.225], [0.037, 0.051, 0.016]);
    oval(eyes, P.dark, [side * 0.089, 0.065 + ey, 0.239], [0.021, 0.033, 0.008]);
    oval(eyes, P.eye, [side * 0.089 - 0.008, 0.083 + ey, 0.247], [0.009, 0.01, 0.004]);
    const x = side * 0.106;
    line(
      head,
      P.dark,
      [
        [x - 0.084, 0.141, 0.207],
        [x + 0.075, 0.145, 0.209],
        [x + 0.091, -0.005, 0.222],
        [x - 0.083, -0.012, 0.225],
      ],
      0.014,
      true,
    );
    line(
      head,
      P.dark,
      [
        [side * 0.196, 0.105, 0.21],
        [side * 0.24, 0.09, 0.1],
        [side * 0.25, 0.08, -0.015],
      ],
      0.009,
    );
    line(
      head,
      P.ink,
      [
        [x - 0.056, 0.185, 0.152],
        [x, 0.205 + side * 0.01, 0.167],
        [x + 0.052, 0.186, 0.157],
      ],
      0.014,
    );
    for (let i = 0; i < 3; i++)
      oval(
        head,
        P.clay,
        [side * (0.123 + (i % 2) * 0.025), -0.064 - i * 0.014, 0.25 - (i % 2) * 0.01],
        [0.005, 0.005, 0.003],
      );
  }
  line(
    head,
    P.dark,
    [
      [-0.025, 0.087, 0.228],
      [0, 0.1, 0.237],
      [0.025, 0.087, 0.228],
    ],
    0.012,
  );
  oval(head, P.clay, [0, -0.027, 0.263], [0.055, 0.035, 0.035]);
  line(
    head,
    P.dark,
    [
      [-0.045, -0.112, 0.245],
      [0.012, -0.126, 0.25],
      [0.072, -0.104, 0.24],
    ],
    0.004,
  );
  // Ear repair stitch is the collection's small imperfection.
  for (let i = 0; i < 3; i++)
    line(
      head,
      P.cream,
      [
        [-0.29 + i * 0.017, 0.25, 0.03],
        [-0.28 + i * 0.017, 0.28, 0.033],
      ],
      0.003,
    );
  props(rig);
  return bake(rig);
}
