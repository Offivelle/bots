import { useGLTF } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import type { WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/**
 * Loading the office's 3D models. Their textures are KTX2 (scripts/pack-glb.ts): they stay
 * compressed in graphics memory instead of being unpacked to full pictures, which is most of the
 * office's memory. Reading them needs a small decoder (public/assets/basis) that turns each
 * texture into whatever this computer's graphics chip understands; which formats those are is
 * asked of the renderer, so a model can only be loaded from inside the canvas.
 */
const decoders = new WeakMap<WebGLRenderer, KTX2Loader>();

function decoderFor(gl: WebGLRenderer): KTX2Loader {
  let decoder = decoders.get(gl);
  if (!decoder) {
    decoder = new KTX2Loader().setTranscoderPath('/assets/basis/').detectSupport(gl);
    decoders.set(gl, decoder);
  }
  return decoder;
}

/** `useGLTF` for this app: meshopt geometry and KTX2 textures. Call it inside the canvas. */
export function useModel(url: string) {
  const gl = useThree((s) => s.gl);
  return useGLTF(url, false, true, (loader) => {
    // drei's loader comes from three-stdlib; three's own KTX2Loader has the methods it calls.
    (loader as unknown as { setKTX2Loader(l: KTX2Loader): void }).setKTX2Loader(decoderFor(gl));
  });
}
