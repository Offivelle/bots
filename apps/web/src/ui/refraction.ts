import { settingsStore } from '../state/settings.ts';
import { worldStore } from '../state/worldStore.ts';

/**
 * Liquid Glass refraction: the edges of the big glass panels bend the world behind them like a
 * lens. Each panel gets its own SVG displacement map, drawn for its exact size and corner radius
 * (a convex bevel: strongest at the rim, none in the middle), used through
 * `backdrop-filter: url(#…)`. Only Chromium (Chrome, Edge, the Mac app) draws SVG backdrop
 * filters; elsewhere the glass simply stays frosted.
 */

const PANELS = '.topbar, .rail, .feed, .card, .modal, .replay-bar, .getting-started, .first-job';
/** Which elements get a lens: the app's panels, or the website's (startRefraction's argument). */
let panels = PANELS;
const BEZEL = 22; // px of rim that bends light
const STRENGTH = 26; // px the world shifts at the very edge
const NS = 'http://www.w3.org/2000/svg';

type Brands = { brands?: { brand: string }[] };
export const refractionSupported = (() => {
  const brands = (navigator as Navigator & { userAgentData?: Brands }).userAgentData?.brands ?? [];
  return brands.some((b) => b.brand === 'Chromium') && CSS.supports('backdrop-filter', 'url(#a)');
})();

let defs: SVGDefsElement | null = null;
let seq = 0;
const lenses = new Map<HTMLElement, { id: string; filter: SVGFilterElement; key: string }>();

function ensureDefs(): SVGDefsElement {
  if (defs) return defs;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.style.pointerEvents = 'none';
  defs = document.createElementNS(NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

/** A displacement map for a w×h rounded rectangle: R/G = x/y shift (128 = none). */
function lensMap(w: number, h: number, radius: number): string {
  const scale = 0.5; // half resolution is plenty for a smooth bevel
  const cw = Math.max(2, Math.round(w * scale));
  const ch = Math.max(2, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(cw, ch);
  const r = Math.min(radius, w / 2, h / 2);
  const bezel = Math.min(BEZEL, w / 2, h / 2);
  for (let py = 0; py < ch; py++) {
    for (let px = 0; px < cw; px++) {
      const x = (px + 0.5) / scale;
      const y = (py + 0.5) / scale;
      // Signed distance to the rounded rectangle's edge (negative inside) and its outward normal.
      const qx = Math.abs(x - w / 2) - (w / 2 - r);
      const qy = Math.abs(y - h / 2) - (h / 2 - r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outside = Math.hypot(ox, oy);
      const dist = outside + Math.min(Math.max(qx, qy), 0) - r;
      let nx = 0;
      let ny = 0;
      if (outside > 0) {
        nx = ox / outside;
        ny = oy / outside;
      } else if (qx > qy) nx = 1;
      else ny = 1;
      nx *= Math.sign(x - w / 2) || 1;
      ny *= Math.sign(y - h / 2) || 1;
      // Convex bevel: the deeper into the rim, the more the light bends inward.
      const t = Math.min(1, Math.max(0, -dist / bezel)); // 0 at the edge … 1 past the bevel
      const bend = (1 - t) ** 2;
      const i = (py * cw + px) * 4;
      img.data[i] = 128 + Math.round(-nx * bend * 127);
      img.data[i + 1] = 128 + Math.round(-ny * bend * 127);
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function attach(el: HTMLElement): void {
  const rect = el.getBoundingClientRect();
  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  if (w < 24 || h < 24) return;
  const radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  const key = `${w}x${h}r${radius}`;
  const known = lenses.get(el);
  if (known?.key === key) return;
  const id = known?.id ?? `lg-lens-${++seq}`;
  const filter = known?.filter ?? (document.createElementNS(NS, 'filter') as SVGFilterElement);
  filter.id = id;
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('width', String(w));
  filter.setAttribute('height', String(h));
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  filter.innerHTML = `<feImage href="${lensMap(w, h, radius)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/><feDisplacementMap in="SourceGraphic" in2="map" scale="${STRENGTH * 2}" xChannelSelector="R" yChannelSelector="G"/>`;
  if (!known) ensureDefs().appendChild(filter);
  lenses.set(el, { id, filter, key });
  el.style.setProperty('backdrop-filter', `url(#${id}) blur(var(--glass-blur)) saturate(var(--glass-sat))`);
}

function detach(el: HTMLElement): void {
  const lens = lenses.get(el);
  if (!lens) return;
  lens.filter.remove();
  lenses.delete(el);
  el.style.removeProperty('backdrop-filter');
}

function wanted(): boolean {
  const s = settingsStore.getState();
  const q = worldStore.getState().quality;
  return refractionSupported && s.refraction && !s.reduceTransparency && (q === 'high' || q === 'ultra');
}

let resize: ResizeObserver | null = null;
let mutations: MutationObserver | null = null;
let pending = 0;

function scan(): void {
  pending = 0;
  const on = wanted();
  document.documentElement.dataset.refraction = on ? 'on' : 'off';
  const current = new Set<HTMLElement>(on ? Array.from(document.querySelectorAll<HTMLElement>(panels)) : []);
  for (const el of Array.from(lenses.keys())) {
    if (!current.has(el) || !el.isConnected) {
      resize?.unobserve(el);
      detach(el);
    }
  }
  for (const el of current) {
    if (!lenses.has(el)) resize?.observe(el);
    attach(el);
  }
}

const later = () => {
  pending ||= window.setTimeout(scan, 120);
};

export function startRefraction(selector = PANELS): void {
  panels = selector;
  if (!refractionSupported) {
    document.documentElement.dataset.refraction = 'off';
    return;
  }
  resize = new ResizeObserver(later);
  mutations = new MutationObserver(later);
  const begin = () => {
    mutations?.observe(document.body, { childList: true, subtree: true });
    scan();
  };
  if (document.body) begin();
  else window.addEventListener('DOMContentLoaded', begin, { once: true });
  settingsStore.subscribe(later);
  worldStore.subscribe((s, prev) => {
    if (s.quality !== prev.quality) later();
  });
}
