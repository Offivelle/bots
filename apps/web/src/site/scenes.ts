/**
 * The website's eight scenes: where the camera looks in each, and the light of the day. Pure
 * functions (tested without a browser): the page's scroll position goes in, a camera comes out.
 *
 * Scroll progress `p` runs from 0 (scene 1 fills the screen) to 7 (scene 8). Between two scenes
 * the camera glides from one shot to the next, resting a little at each.
 */

export type Layout = 'wide' | 'tall';
export type Scheme = 'dark' | 'light';
export type V3 = [number, number, number];

/** One camera shot, described around what it looks at. */
export interface Shot {
  /** The point looked at (metres, in the office's floor plan). */
  target: V3;
  /** Around the target, in degrees: 0 = from the front (south), 90 = from the east. */
  azimuth: number;
  /** Above the floor, in degrees: 90 = straight down. */
  elevation: number;
  /** About how many metres across the picture shows (the distance follows the screen's shape). */
  span: number;
  /** While the visitor scrolls through the scene, the target slides this far (half before, half after). */
  pan?: V3;
  /** Turns slowly around the target while the visitor stays (the first and last scene). */
  circle?: boolean;
  /** Where the target sits on the screen, if not the layout's usual place (see SHIFT). */
  shift?: number;
}

export interface Scene {
  id: string;
  wide: Shot;
  /** Tall screens (phones): the office is seen from its side, so its length runs down the screen. */
  tall: Shot;
  /** The hour of the day: light mode runs from morning to sunset, dark mode from evening to night. */
  hour: Record<Scheme, number>;
}

/** The whole office from above (the building is 48 × 26 m). */
const OVERVIEW: V3 = [24, 0, 13];
const FRONT_DESK: V3 = [28.6, 0.8, 18.6];
/** Between the lobby's door and its first waiting spot (29.6, 17.2), by the desk. */
const WAITING: V3 = [28.9, 0.9, 16.6];

const ARRIVAL: Pick<Scene, 'wide' | 'tall'> = {
  wide: { target: [24, 0, 12.5], azimuth: -10, elevation: 48, span: 76, shift: 0.1, circle: true },
  tall: { target: OVERVIEW, azimuth: 90, elevation: 56, span: 38, shift: 0.24, circle: true },
};

export const SCENES: Scene[] = [
  { id: 'arrival', ...ARRIVAL, hour: { light: 9, dark: 17.2 } },
  {
    id: 'ceo',
    wide: { target: [35.4, 0.8, 19.4], azimuth: -28, elevation: 48, span: 13 },
    tall: { target: [35.4, 0.8, 19.4], azimuth: 60, elevation: 52, span: 9 },
    hour: { light: 9.6, dark: 17.6 },
  },
  {
    id: 'team',
    // Along the desks, from the CEO's end of the building (Noor, Mia, Leo) toward the lab.
    wide: { target: [31, 0.6, 11], pan: [-20, 0, 0], azimuth: -10, elevation: 42, span: 28 },
    tall: { target: [31, 0.6, 12], pan: [-12, 0, 0], azimuth: 30, elevation: 46, span: 17 },
    hour: { light: 10.4, dark: 18 },
  },
  {
    id: 'work',
    wide: { target: [26.5, 0.8, 6], pan: [-4, 0, 0], azimuth: 6, elevation: 46, span: 34, shift: 0.2 },
    tall: { target: [28, 0.8, 5.4], pan: [-10, 0, 0], azimuth: 0, elevation: 54, span: 17 },
    hour: { light: 11.4, dark: 18.4 },
  },
  {
    id: 'approve',
    // The way in from the corridor and the front desk's first waiting spot, where the one asking stands.
    wide: { target: WAITING, azimuth: 20, elevation: 48, span: 13 },
    tall: { target: [29.6, 0.9, 16.8], azimuth: 36, elevation: 54, span: 9 },
    hour: { light: 12.8, dark: 18.8 },
  },
  {
    id: 'mac',
    wide: { target: OVERVIEW, azimuth: 0, elevation: 58, span: 80, shift: 0.08 },
    tall: { target: OVERVIEW, azimuth: 90, elevation: 62, span: 62, shift: 0.19 },
    hour: { light: 14.6, dark: 19.4 },
  },
  {
    id: 'phone',
    wide: { target: [27.5, 0.8, 18.5], azimuth: -14, elevation: 42, span: 24, shift: 0.02 },
    tall: { target: FRONT_DESK, azimuth: 40, elevation: 48, span: 14 },
    hour: { light: 16.6, dark: 20.2 },
  },
  { id: 'join', ...ARRIVAL, hour: { light: 19.7, dark: 21.6 } },
];

/** The camera's field of view (vertical, degrees): a little wider on tall screens. */
export const FOV: Record<Layout, number> = { wide: 40, tall: 50 };

/**
 * Where the office sits on the screen (a lens shift, as a share of the screen): on wide screens
 * the words are on the left, so the office moves right; on tall ones they are at the bottom.
 */
export const SHIFT: Record<Layout, { x: number; y: number }> = {
  wide: { x: 0.17, y: 0 },
  tall: { x: 0, y: 0.2 },
};

/** How fast the first and last scene turn around the office, in degrees per second. */
export const CIRCLE_SPEED = 2.4;

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The blend between scene i and i+1 at fraction f: still at both ends, so each scene rests a moment. */
export function blendAt(f: number): number {
  return smooth(clamp((f - 0.1) / 0.8, 0, 1));
}

/** Which scene the visitor is in (0-based): the nearest one. */
export function sceneAt(p: number): number {
  return clamp(Math.round(p), 0, SCENES.length - 1);
}

/** The distance that shows `span` metres across, for this screen shape and field of view. */
export function distanceFor(span: number, aspect: number, fovDeg: number): number {
  const half = Math.atan(Math.tan((fovDeg * DEG) / 2) * aspect);
  return span / 2 / Math.tan(half);
}

interface Orbit {
  target: V3;
  shift: number;
  /** Radians. */
  azimuth: number;
  elevation: number;
  distance: number;
}

function orbitOf(shot: Shot, layout: Layout, local: number, aspect: number, spin: number): Orbit {
  const l = clamp(local, -0.5, 0.5);
  const pan = shot.pan ?? [0, 0, 0];
  const fov = FOV[layout];
  return {
    target: [shot.target[0] + pan[0] * l, shot.target[1] + pan[1] * l, shot.target[2] + pan[2] * l],
    shift: shot.shift ?? (layout === 'wide' ? SHIFT.wide.x : SHIFT.tall.y),
    azimuth: (shot.azimuth + (shot.circle ? spin : 0)) * DEG,
    elevation: shot.elevation * DEG,
    distance: distanceFor(shot.span, aspect, fov),
  };
}

/** The shortest way round from angle a to b (radians). */
function nearest(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d;
}

export interface Camera {
  position: V3;
  target: V3;
  fov: number;
  /** The lens shift: across (wide screens) or up (tall ones), as a share of the screen. */
  shift: { x: number; y: number };
}

/**
 * The camera at scroll progress `p`. `spin` is how far (degrees) the first and last scene have
 * turned so far. Long moves rise a little, like a crane, so the office stays in view.
 */
export function cameraAt(p: number, layout: Layout, aspect: number, spin = 0): Camera {
  const last = SCENES.length - 1;
  const q = clamp(p, -0.5, last + 0.5);
  const i = clamp(Math.floor(q), 0, last);
  const f = q - i;
  const fov = FOV[layout];
  const from = SCENES[i] as Scene;
  const to = SCENES[Math.min(last, i + 1)] as Scene;
  const a = orbitOf(from[layout], layout, f, aspect, spin);
  const b = orbitOf(to[layout], layout, f - 1, aspect, spin);
  const u = i === last ? 0 : blendAt(f);
  const target: V3 = [
    lerp(a.target[0], b.target[0], u),
    lerp(a.target[1], b.target[1], u),
    lerp(a.target[2], b.target[2], u),
  ];
  const azimuth = lerp(a.azimuth, nearest(a.azimuth, b.azimuth), u);
  const elevation = lerp(a.elevation, b.elevation, u);
  const travel = Math.hypot(b.target[0] - a.target[0], b.target[2] - a.target[2]);
  const crane = 1 + Math.min(0.35, travel / 60) * Math.sin(Math.PI * u);
  const distance = Math.exp(lerp(Math.log(a.distance), Math.log(b.distance), u)) * crane;
  const flat = Math.cos(elevation) * distance;
  const shift = lerp(a.shift, b.shift, u);
  return {
    position: [
      target[0] + Math.sin(azimuth) * flat,
      target[1] + Math.sin(elevation) * distance,
      target[2] + Math.cos(azimuth) * flat,
    ],
    target,
    fov,
    shift: layout === 'wide' ? { x: shift, y: 0 } : { x: 0, y: shift },
  };
}

/** The hour of the day at progress `p`: the light moves on as the visitor scrolls. */
export function hourAt(p: number, scheme: Scheme): number {
  const last = SCENES.length - 1;
  const q = clamp(p, 0, last);
  const i = Math.min(last - 1, Math.floor(q));
  const u = blendAt(q - i);
  const a = (SCENES[i] as Scene).hour[scheme];
  const b = (SCENES[i + 1] as Scene).hour[scheme];
  return lerp(a, b, u);
}

/** Whether scene i turns slowly around the office. */
export function circles(i: number, layout: Layout): boolean {
  return !!SCENES[i]?.[layout].circle;
}
