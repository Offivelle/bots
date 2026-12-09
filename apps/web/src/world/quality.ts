import { tx } from '../i18n/index.ts';
import { softwareDrawing } from '../ui/webgl.ts';

/** Graphics quality: what the world draws, from light (phones) to everything (fast desktops). */
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  label: string;
  blurb: string;
  /** Post-processing: ambient occlusion, bloom, filmic tone mapping, SMAA. */
  effects: boolean;
  /** Highest device-pixel ratio. */
  dpr: number;
  /**
   * How many pixels the office may be drawn with, in millions. A big window on a sharp screen is
   * drawn a little softer instead of four times as heavy; panels and labels stay sharp.
   */
  megapixels: number;
  shadows: boolean;
  shadowMap: number;
  /** Decorations (books, plants, clocks…): never, only inside rooms (not the overview), always. */
  decor: 'never' | 'rooms' | 'always';
  decorShadows: boolean;
  /** Full-resolution ambient occlusion. */
  fineAO: boolean;
}

export const QUALITY: Record<Quality, QualityPreset> = {
  low: {
    label: tx('Low'),
    blurb: tx('Fastest: no shadows or effects, no decorations'),
    effects: false,
    dpr: 1,
    megapixels: 2.1,
    shadows: false,
    shadowMap: 1024,
    decor: 'never',
    decorShadows: false,
    fineAO: false,
  },
  medium: {
    label: tx('Medium'),
    blurb: tx('Shadows and decorations inside rooms, no effects'),
    effects: false,
    dpr: 1.5,
    megapixels: 3,
    shadows: true,
    shadowMap: 2048,
    decor: 'rooms',
    decorShadows: false,
    fineAO: false,
  },
  high: {
    label: tx('High'),
    blurb: tx('Effects, sharp shadows, decorations inside rooms'),
    effects: true,
    dpr: 2,
    megapixels: 4,
    shadows: true,
    shadowMap: 2048,
    decor: 'rooms',
    decorShadows: false,
    fineAO: false,
  },
  ultra: {
    label: tx('Ultra'),
    blurb: tx('Everything, everywhere — for fast machines'),
    effects: true,
    dpr: 2,
    megapixels: 8.3,
    shadows: true,
    shadowMap: 4096,
    decor: 'always',
    decorShadows: true,
    fineAO: true,
  },
};

const KEY = 'mw-quality';
/** Phones and tablets get a lighter world by default. */
export const TOUCH = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
/** `?fx=0` / `?fx=1` still forces post-processing off/on (screenshots, slow machines). */
const FX_PARAM = new URLSearchParams(window.location.search).get('fx');

export function initialQuality(): Quality {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && saved in QUALITY) return saved as Quality;
  } catch {
    // private window: use the default
  }
  // Without a graphics card every picture is drawn by the processor: the lightest level.
  if (TOUCH || softwareDrawing()) return 'low';
  // A small computer starts one step lighter; the owner can raise it in Settings → World.
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  const small = (memory !== undefined && memory <= 4) || (navigator.hardwareConcurrency ?? 8) <= 4;
  return small ? 'medium' : 'high';
}

export function rememberQuality(q: Quality): void {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    // not remembered; still applied
  }
}

/**
 * Without a graphics card the office is drawn with this many pixels (in millions) at most,
 * whatever the level: a soft picture that moves, instead of a sharp one that stands still.
 */
export const SOFTWARE_MEGAPIXELS = 0.35;

/** Whether post-processing runs: the preset (or the owner's tweak), unless `?fx=` forces it. */
export function effectsFor(effects: boolean): boolean {
  return FX_PARAM === null ? effects : FX_PARAM !== '0';
}

/** One step down (or up) the quality ladder — automatic quality uses it. */
export function stepQuality(q: Quality, dir: -1 | 1): Quality {
  const order = Object.keys(QUALITY) as Quality[];
  const i = order.indexOf(q) + dir;
  return order[Math.min(order.length - 1, Math.max(0, i))] ?? q;
}
