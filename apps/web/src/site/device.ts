/**
 * What the visitor's device can show. Read once by the page (page.ts) before anything heavy loads.
 *   live   the real 3D office (WebGL 2 on a real graphics chip, motion allowed)
 *   still  a picture per scene (no WebGL, a software renderer, Reduce Motion or Save Data)
 * `?office=live` / `?office=still` force one (tests, screenshots).
 */

/** full: recent Macs and PCs · lower: older or integrated graphics · phone: phones and tablets. */
export type Tier = 'full' | 'lower' | 'phone';

/** Phones and tablets: the app's own rule (world/quality.ts), lighter office, fewer people. */
export function isPhone(): boolean {
  return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
}

let renderer: string | null | undefined;

/** The graphics chip's name, or null without WebGL 2. */
function graphics(): string | null {
  if (renderer !== undefined) return renderer;
  renderer = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    renderer = null;
  }
  return renderer;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

export function officeMode(params: URLSearchParams): 'live' | 'still' {
  const forced = params.get('office');
  if (forced === 'live' || forced === 'still') return forced;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'still';
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return 'still';
  const gpu = graphics();
  if (!gpu || SOFTWARE.test(gpu)) return 'still';
  return 'live';
}

export function tier(): Tier {
  if (isPhone()) return 'phone';
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if ((memory !== undefined && memory < 4) || navigator.hardwareConcurrency <= 2) return 'lower';
  // Intel graphics (older Macs and laptops) get the lighter office; Apple chips and real graphics cards the full one.
  if (/intel/i.test(graphics() ?? '')) return 'lower';
  return 'full';
}

/** Who the office shows on phones: the CEO, the researcher and the engineer. */
export const ON_PHONES = ['ceo', 'leo', 'sam'];
