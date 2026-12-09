let cached: { can: boolean; software: boolean } | undefined;

/** Names of drawing programs that work without a graphics card (Chrome's, Linux's, Windows'). */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/** Whether a drawing program of this name draws without a graphics card. */
export function isSoftwareRenderer(name: string): boolean {
  return SOFTWARE.test(name);
}

/** Asked once: making a 3D canvas only to ask is not free. */
function probe(): { can: boolean; software: boolean } {
  if (cached) return cached;
  cached = { can: false, software: false };
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      cached = { can: true, software: isSoftwareRenderer(name) };
    }
  } catch {
    // no 3D here
  }
  return cached;
}

/** Whether this browser can draw the 3D office (WebGL 2). */
export function hasWebGL(): boolean {
  return probe().can;
}

/**
 * Whether the 3D office would be drawn without a graphics card (a virtual machine, a remote
 * desktop, a computer whose graphics driver is missing). It can be drawn, but only a few pictures
 * a second: the app then opens in the Chat view and draws the office small and light.
 */
export function softwareDrawing(): boolean {
  return probe().software;
}
