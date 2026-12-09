import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { useLayoutEffect, useRef } from 'react';

/**
 * Post-processing for the higher qualities: ambient occlusion, a soft bloom, filmic tone mapping
 * and SMAA. Its own file, so the website loads it only on devices that use it.
 */
export function Effects({ fine }: { fine: boolean }) {
  // Left to itself the occlusion pass notices any see-through material (glass walls, labels'
  // rings) and switches to a mode that draws the whole office twice more each frame into two
  // extra full-size buffers. The difference behind faint glass isn't visible; the cost is.
  const ao = useRef<{ configuration: { transparencyAware: boolean } } | null>(null);
  useLayoutEffect(() => {
    if (ao.current) ao.current.configuration.transparencyAware = false;
  }, []);
  return (
    <EffectComposer multisampling={0}>
      <N8AO
        // biome-ignore lint/suspicious/noExplicitAny: the wrapper's ref type doesn't expose the pass
        ref={ao as any}
        aoRadius={0.45}
        intensity={1.5}
        distanceFalloff={1}
        quality={fine ? 'high' : 'medium'}
        halfRes={!fine}
      />
      <Bloom mipmapBlur luminanceThreshold={1.1} intensity={0.35} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <SMAA />
    </EffectComposer>
  );
}
