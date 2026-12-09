import { Color } from 'three';
import { settingsStore, TIME_OF_DAY } from '../state/settings.ts';

/** `?tod=21.5` shows the world at that local hour (screenshots, previews). */
const TOD_PARAM = new URLSearchParams(window.location.search).get('tod');

export interface Daylight {
  /** 0 at night … 1 at noon. */
  sun: number;
  /** Sun direction around the building: 0 = east (morning) … 1 = west (evening). */
  arc: number;
  sunColor: Color;
  sunIntensity: number;
  hemiIntensity: number;
  envIntensity: number;
  backgroundIntensity: number;
  /** Warm light from the office's own lamps, strongest at night. */
  lamps: number;
}

const NOON = new Color('#fff3e2');
const LOW_SUN = new Color('#ffb36b');
const MOON = new Color('#9fb3d9');
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The light outside at local time `hour` (0–24). Sunrise ~6:30, sunset ~19:30. */
export function daylightAt(hour: number): Daylight {
  const day = (hour - 6.5) / 13; // 0 at sunrise, 1 at sunset
  const sun = day > 0 && day < 1 ? Math.sin(Math.PI * day) : 0;
  // Twilight: a little light for 40 minutes either side.
  const twilight = Math.max(0, 1 - Math.min(Math.abs(hour - 6.5), Math.abs(hour - 19.5)) / 0.66);
  const lit = Math.max(sun, twilight * 0.12);
  const sunColor = sun > 0 ? LOW_SUN.clone().lerp(NOON, smooth(Math.min(1, sun * 1.6))) : MOON.clone();
  return {
    sun: lit,
    arc: Math.min(1, Math.max(0, day)),
    sunColor,
    sunIntensity: sun > 0 ? 0.35 + 2.75 * smooth(lit) : 0.25,
    hemiIntensity: 0.16 + 0.29 * lit,
    envIntensity: 0.14 + 0.46 * lit,
    backgroundIntensity: 0.12 + 0.88 * lit,
    lamps: 1 - smooth(Math.min(1, lit * 1.4)),
  };
}

/** A fixed hour set by code, e.g. the website's scroll (morning at the top, evening at the end). */
export const hourOverride: { current: number | null } = { current: null };

export function localHour(): number {
  if (hourOverride.current !== null) return hourOverride.current;
  if (TOD_PARAM !== null && !Number.isNaN(Number(TOD_PARAM))) return ((Number(TOD_PARAM) % 24) + 24) % 24;
  // Settings → World → Time of day: a fixed light instead of the clock.
  const fixed = settingsStore.getState().timeOfDay;
  if (fixed !== 'live') return TIME_OF_DAY[fixed];
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}
