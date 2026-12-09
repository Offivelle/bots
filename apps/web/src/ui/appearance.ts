import { createStore } from 'zustand/vanilla';
import { tx } from '../i18n/index.ts';
import { type AccentId, type Settings, settingsStore, type ThemeId } from '../state/settings.ts';
import { worldStore } from '../state/worldStore.ts';

export type Scheme = 'dark' | 'light';

/** Apple's system colors, in their dark- and light-appearance versions. */
export const ACCENTS: Record<
  Exclude<AccentId, 'theme' | 'system'>,
  { name: string; dark: string; light: string }
> = {
  blue: { name: tx('Blue'), dark: '#0A84FF', light: '#007AFF' },
  purple: { name: tx('Purple'), dark: '#BF5AF2', light: '#AF52DE' },
  pink: { name: tx('Pink'), dark: '#FF375F', light: '#FF2D55' },
  red: { name: tx('Red'), dark: '#FF453A', light: '#FF3B30' },
  orange: { name: tx('Orange'), dark: '#FF9F0A', light: '#FF9500' },
  yellow: { name: tx('Yellow'), dark: '#FFD60A', light: '#FFCC00' },
  green: { name: tx('Green'), dark: '#30D158', light: '#34C759' },
  graphite: { name: tx('Graphite'), dark: '#98989D', light: '#8E8E93' },
};

export const THEMES: Record<
  ThemeId,
  { name: string; blurb: string; accent: { dark: string; light: string } | null }
> = {
  golden: {
    name: tx('Golden Hour'),
    blurb: tx('Graphite glass and warm gold — calm, easy on the eyes at night.'),
    accent: { dark: '#E9B44C', light: '#C08417' },
  },
  ocean: {
    name: tx('Deep Ocean'),
    blurb: tx('Navy-tinted glass and Apple blue — cool and focused.'),
    accent: { dark: '#0A84FF', light: '#007AFF' },
  },
  mac: {
    name: tx('Follow my Mac'),
    blurb: tx('Neutral glass in your Mac’s own accent color, light by day and dark at night.'),
    accent: null,
  },
};

/** The 3D world's surroundings per theme: the table under the model and the fog. */
export const WORLD_BG: Record<ThemeId, Record<Scheme, string>> = {
  golden: { dark: '#15181c', light: '#d9d6cf' },
  ocean: { dark: '#0b1220', light: '#d3dce8' },
  mac: { dark: '#17181b', light: '#dcdde1' },
};

export interface Look {
  scheme: Scheme;
  accent: string;
  worldBg: string;
}

/** What the page looks like right now (resolved from the settings and the system). */
export const lookStore = createStore<Look>(() => ({
  scheme: 'dark',
  accent: '#E9B44C',
  worldBg: WORLD_BG.golden.dark,
}));

declare global {
  interface Window {
    /** The Mac app's bridge (apps/desktop/src/preload.ts). */
    offivelle?: {
      desktop?: boolean;
      platform?: string;
      accentColor?: () => Promise<string | null>;
      onAccentColor?: (cb: (hex: string | null) => void) => () => void;
      setThemeSource?: (source: 'system' | 'light' | 'dark') => void;
      onOpenSettings?: (cb: () => void) => () => void;
      onOpenReport?: (cb: () => void) => () => void;
      /** The menu bar's "Add a company or project…" (several companies: hud/worlds.ts). */
      onOpenSwitcher?: (cb: () => void) => () => void;
      /** A small picture (a PNG as a data address) of one of an agent's own pages, or null. */
      thumbnail?: (url: string) => Promise<string | null>;
      [key: string]: unknown;
    };
  }
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
let systemAccent: string | null = null;

/** The Mac's accent color: from the desktop app, else the browser's own AccentColor. */
function browserAccent(): string | null {
  try {
    const probe = document.createElement('span');
    probe.style.color = 'AccentColor';
    if (!probe.style.color) return null;
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const m = rgb.match(/\d+(\.\d+)?/g);
    if (!m || m.length < 3) return null;
    return `#${m
      .slice(0, 3)
      .map((n) => Math.round(Number(n)).toString(16).padStart(2, '0'))
      .join('')}`;
  } catch {
    return null;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h.slice(0, 6);
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [0, 1, 2].map((i) => Math.round((a[i] ?? 0) + ((b[i] ?? 0) - (a[i] ?? 0)) * t)) as [
    number,
    number,
    number,
  ];
}

function luminance([r, g, b]: [number, number, number]): number {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
}

const triple = (c: [number, number, number]) => c.join(' ');

export function resolveScheme(s: Settings): Scheme {
  if (s.mode === 'auto') return darkQuery.matches ? 'dark' : 'light';
  return s.mode;
}

export function resolveAccent(s: Settings, scheme: Scheme): string {
  if (s.accent === 'system') return systemAccent ?? ACCENTS.blue[scheme];
  if (s.accent !== 'theme') return ACCENTS[s.accent][scheme];
  const t = THEMES[s.theme].accent;
  if (t) return t[scheme];
  return systemAccent ?? ACCENTS.blue[scheme];
}

/** Writes the settings onto the page: theme and scheme attributes and the glass and accent variables. */
export function applyAppearance(s: Settings = settingsStore.getState()): void {
  const root = document.documentElement;
  const scheme = resolveScheme(s);
  const accent = resolveAccent(s, scheme);
  const rgb = hexToRgb(accent);
  const dark = scheme === 'dark';

  root.dataset.theme = s.theme;
  root.dataset.scheme = scheme;
  root.dataset.glass = s.glass;
  root.dataset.motion = s.reduceMotion ? 'reduce' : 'full';
  root.dataset.transparency = s.reduceTransparency ? 'reduce' : 'full';
  root.dataset.contrast = s.increaseContrast ? 'more' : 'normal';
  root.dataset.highlights = s.highlights && !s.reduceMotion ? 'on' : 'off';
  root.style.colorScheme = scheme;

  // Liquid Glass: how much of the world shows through. Tinted is denser than clear; the slider
  // moves both between "more opaque" and "clearer". Reduce transparency makes it solid.
  const t = Math.min(1, Math.max(0, s.transparency));
  const clear = s.glass === 'clear';
  let alpha = clear ? 0.44 - 0.3 * t : 0.84 - 0.4 * t;
  if (!dark) alpha += clear ? 0.12 : 0.06;
  if (s.increaseContrast) alpha = Math.max(alpha, 0.8);
  if (s.reduceTransparency) alpha = 0.97;
  const blur = s.reduceTransparency ? 0 : clear ? 10 + 8 * (1 - t) : 22 + 12 * (1 - t);
  root.style.setProperty('--glass-a', alpha.toFixed(3));
  root.style.setProperty('--glass-blur', `${blur.toFixed(1)}px`);
  root.style.setProperty('--glass-sheen', (clear ? 0.16 : 0.07).toFixed(3));
  root.style.setProperty('--fs', String(Math.min(1.3, Math.max(0.85, s.textScale))));
  // In-world labels are blurred glass only where the GPU has room for it.
  const q = worldStore.getState().quality;
  root.dataset.labels = !s.reduceTransparency && (q === 'high' || q === 'ultra') ? 'glass' : 'flat';

  // Accent: the fill, readable text on top of it, and a tint for text on glass.
  const onAccent = luminance(rgb) > 0.36 ? '#1d1606' : '#ffffff';
  const text = dark ? mix(rgb, [255, 255, 255], 0.38) : mix(rgb, [0, 0, 0], 0.28);
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-rgb', triple(rgb));
  root.style.setProperty('--on-accent', onAccent);
  root.style.setProperty('--accent-text', `rgb(${triple(text)})`);

  const worldBg = WORLD_BG[s.theme][scheme];
  root.style.setProperty('--world-bg', worldBg);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', worldBg);

  const prev = lookStore.getState();
  if (prev.scheme !== scheme || prev.accent !== accent || prev.worldBg !== worldBg) {
    lookStore.setState({ scheme, accent, worldBg });
  }
  window.offivelle?.setThemeSource?.(s.mode === 'auto' ? 'system' : s.mode);
}

/** Applies the appearance now and whenever the settings, the system scheme or the Mac's accent change. */
export function startAppearance(): void {
  systemAccent = browserAccent();
  applyAppearance();
  settingsStore.subscribe((s) => applyAppearance(s));
  darkQuery.addEventListener('change', () => applyAppearance());
  worldStore.subscribe((s, prev) => {
    if (s.quality !== prev.quality) applyAppearance();
  });
  const bridge = window.offivelle;
  if (bridge?.accentColor) {
    void bridge.accentColor().then((hex) => {
      if (hex) systemAccent = hex;
      applyAppearance();
    });
  }
  bridge?.onAccentColor?.((hex) => {
    systemAccent = hex;
    applyAppearance();
  });
  startHighlights();
}

/**
 * Liquid Glass catches the light where the pointer is. Only the glass under the pointer is lit
 * (its own --lx/--ly), so moving the mouse never restyles the whole page.
 */
function startHighlights(): void {
  const root = document.documentElement;
  let frame = 0;
  let lit: HTMLElement | null = null;
  let last: PointerEvent | null = null;
  const unlight = () => {
    lit?.removeAttribute('data-lit');
    lit = null;
  };
  const update = () => {
    frame = 0;
    const e = last;
    if (!e || root.dataset.highlights !== 'on') return unlight();
    const el = (e.target as Element | null)?.closest?.('.glass') as HTMLElement | null;
    if (el !== lit) {
      unlight();
      lit = el;
      lit?.setAttribute('data-lit', '');
    }
    if (!lit) return;
    const r = lit.getBoundingClientRect();
    lit.style.setProperty('--lx', `${Math.round(e.clientX - r.left)}px`);
    lit.style.setProperty('--ly', `${Math.round(e.clientY - r.top)}px`);
  };
  window.addEventListener(
    'pointermove',
    (e) => {
      last = e;
      frame ||= requestAnimationFrame(update);
    },
    { passive: true },
  );
  document.addEventListener('pointerleave', unlight);
}
