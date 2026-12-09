import { createStore } from 'zustand/vanilla';
import { SITE } from '../site/mode.ts';
import { hasWebGL, softwareDrawing } from '../ui/webgl.ts';
import { QUALITY, type Quality, type QualityPreset } from '../world/quality.ts';
import { setQuality, worldStore } from './worldStore.ts';

/** The app's color direction: warm graphite and gold, navy and Apple blue, or the Mac's own look. */
export type ThemeId = 'golden' | 'ocean' | 'mac';
export type ColorMode = 'auto' | 'light' | 'dark';
/** Liquid Glass, like macOS: clear shows more of the world; tinted is calmer and easier to read. */
export type GlassLook = 'clear' | 'tinted';
export type AccentId =
  | 'theme'
  | 'system'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'graphite';
export type TimeOfDay = 'live' | 'morning' | 'noon' | 'sunset' | 'night';
export type DecorChoice = QualityPreset['decor'];

export interface WorldTweaks {
  effects?: boolean;
  shadows?: boolean;
  shadowMap?: number;
  decor?: DecorChoice;
  decorShadows?: boolean;
  dpr?: number;
}

export interface Settings {
  /**
   * How the company is shown: the 3D office, or the Chat view (a messenger with each agent's
   * Screen beside the conversation; nothing 3D is drawn, so it is light on a small computer).
   */
  view: 'office' | 'chat';
  /**
   * On a computer without a graphics card the 3D office is not drawn until the owner asks for
   * it ("Show the office anyway"): it would be slow there, and starting it holds the page up.
   */
  slowOffice: boolean;
  theme: ThemeId;
  mode: ColorMode;
  accent: AccentId;
  glass: GlassLook;
  /** 0 = most opaque … 1 = clearest. */
  transparency: number;
  /** Light on the glass follows the pointer. */
  highlights: boolean;
  /** Glass edges bend the world behind them (Chromium only). */
  refraction: boolean;
  /** Text scale: 0.9 … 1.25. */
  textScale: number;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  increaseContrast: boolean;
  /** Top bar: tool calls, lines written, idle agents and today's spend. */
  showCounters: boolean;
  showMinimap: boolean;
  showFeed: boolean;
  /** Which round of defaults these settings were saved with (see `load`). */
  v: number;
  /** World */
  autoQuality: boolean;
  tweaks: WorldTweaks;
  timeOfDay: TimeOfDay;
  roomLabels: boolean;
  zoneLabels: boolean;
  agentLabels: boolean;
  /** What each agent is doing, under their name. */
  doingLabels: boolean;
  /** What agents say floats over their heads for a few seconds. */
  bubbles: boolean;
  /** Confetti, a wave and a notice when a task is finished. */
  celebrations: boolean;
  /** On the first visit of the day, the CEO sums up what happened while you were away. */
  briefing: boolean;
  /**
   * How a job is explained on an agent's Screen: `ask` = built-in plain phrases, and the agent's
   * own explanation when "Explain simply" is pressed; `always` = the agent explains every job by
   * itself when it ends (a short extra turn of the plan each time).
   */
  explain: 'ask' | 'always';
  /** Camera: seconds with no mouse, touch or keys before the Tour starts by itself (0 = never). */
  autopilotDelay: number;
  /** The Tour says who is on screen and what they're doing. */
  captions: boolean;
  /** Bars and panels fade away while the camera tours by itself. */
  quietAutopilot: boolean;
}

const KEY = 'mw-settings';
const systemMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const systemTransparency = () => window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
const systemContrast = () => window.matchMedia('(prefers-contrast: more)').matches;

/**
 * Where the 3D office can't be drawn, or the computer is too small to draw it comfortably
 * (4 GB of memory or less, or no graphics card: a virtual machine, a remote desktop), the app
 * opens in the Chat view. The owner can switch any time.
 */
function firstView(): Settings['view'] {
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  return !hasWebGL() || softwareDrawing() || (memory !== undefined && memory <= 4) ? 'chat' : 'office';
}

export function defaultSettings(): Settings {
  return {
    view: firstView(),
    slowOffice: false,
    theme: 'golden',
    mode: 'dark',
    accent: 'theme',
    glass: 'tinted',
    transparency: 0.5,
    highlights: true,
    refraction: true,
    textScale: 1,
    reduceMotion: systemMotion(),
    reduceTransparency: systemTransparency(),
    increaseContrast: systemContrast(),
    showCounters: false,
    showMinimap: true,
    showFeed: true,
    autoQuality: true,
    v: 2,
    tweaks: {},
    timeOfDay: 'live',
    roomLabels: true,
    zoneLabels: true,
    agentLabels: true,
    doingLabels: true,
    bubbles: true,
    celebrations: true,
    briefing: true,
    explain: 'ask',
    autopilotDelay: 60,
    captions: true,
    quietAutopilot: true,
  };
}

function load(): Settings {
  const base = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<Settings>;
    const merged = { ...base, ...saved, tweaks: { ...saved.tweaks } };
    // Version 2: automatic quality is on from the start. It was off before, so a saved "off" from
    // then was never the owner's choice; switching it off (or picking a level) after this sticks.
    if ((saved.v ?? 1) < 2) return { ...merged, autoQuality: true, v: 2 };
    return merged;
  } catch {
    return base;
  }
}

export const settingsStore = createStore<Settings>(() => load());

settingsStore.subscribe((s) => {
  // The website shows the office with its own settings and keeps nothing in the visitor's browser.
  if (SITE) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // private window: settings last until the page closes
  }
});

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  settingsStore.setState({ [key]: value } as Pick<Settings, K>);
}

/** Back to how Offivelle Bots first looked (appearance only, or the world only). */
export function resetSettings(part: 'appearance' | 'world'): void {
  const d = defaultSettings();
  if (part === 'appearance') {
    const {
      theme,
      mode,
      accent,
      glass,
      transparency,
      highlights,
      refraction,
      textScale,
      reduceMotion,
      reduceTransparency,
      increaseContrast,
      showCounters,
      showMinimap,
      showFeed,
    } = d;
    settingsStore.setState({
      theme,
      mode,
      accent,
      glass,
      transparency,
      highlights,
      refraction,
      textScale,
      reduceMotion,
      reduceTransparency,
      increaseContrast,
      showCounters,
      showMinimap,
      showFeed,
    });
  } else {
    const {
      autoQuality,
      tweaks,
      timeOfDay,
      roomLabels,
      zoneLabels,
      agentLabels,
      doingLabels,
      bubbles,
      celebrations,
      briefing,
      autopilotDelay,
      captions,
      quietAutopilot,
    } = d;
    settingsStore.setState({
      autoQuality,
      tweaks,
      timeOfDay,
      roomLabels,
      zoneLabels,
      agentLabels,
      doingLabels,
      bubbles,
      celebrations,
      briefing,
      autopilotDelay,
      captions,
      quietAutopilot,
    });
    setQuality(window.matchMedia('(pointer: coarse)').matches ? 'low' : 'high');
  }
}

/** Picking a preset clears the owner's own tweaks (and automatic quality). */
export function choosePreset(quality: Quality): void {
  settingsStore.setState({ tweaks: {}, autoQuality: false });
  setQuality(quality);
}

export function setTweak<K extends keyof WorldTweaks>(key: K, value: WorldTweaks[K]): void {
  settingsStore.setState((s) => ({ tweaks: { ...s.tweaks, [key]: value } }));
}

/** What the world actually draws: the quality preset plus the owner's own tweaks. */
export function worldPreset(quality = worldStore.getState().quality): QualityPreset {
  const t = settingsStore.getState().tweaks;
  const p = QUALITY[quality];
  return {
    ...p,
    effects: t.effects ?? p.effects,
    shadows: t.shadows ?? p.shadows,
    shadowMap: t.shadowMap ?? p.shadowMap,
    decor: t.decor ?? p.decor,
    decorShadows: t.decorShadows ?? p.decorShadows,
    dpr: t.dpr ?? p.dpr,
  };
}

export function tweaked(): boolean {
  return Object.values(settingsStore.getState().tweaks).some((v) => v !== undefined);
}

/** The local hour each fixed time of day shows. */
export const TIME_OF_DAY: Record<Exclude<TimeOfDay, 'live'>, number> = {
  morning: 8.5,
  noon: 13,
  sunset: 19.2,
  night: 22.5,
};
