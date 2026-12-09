import { Canvas } from '@react-three/fiber';
import { Suspense, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { NoWebGL } from '../hud/Loader.tsx';
import { settingsStore } from '../state/settings.ts';
import { selectAgent, worldStore } from '../state/worldStore.ts';
import { lookStore } from '../ui/appearance.ts';
import { hasWebGL, softwareDrawing } from '../ui/webgl.ts';
import { Agents } from './Agents.tsx';
import { Building } from './Building.tsx';
import { CameraRig } from './CameraRig.tsx';
import { setOfficeCanvas } from './capture.ts';
import { litScreens } from './DeskScreens.tsx';
import { Effects } from './Effects.tsx';
import { FrameLoop, framesDrawn } from './FrameLoop.tsx';
import { floorplan } from './floorplan.ts';
import { Governor } from './Governor.tsx';
import { LabelProjector } from './LabelProjector.tsx';
import { MadeProps } from './MadeProps.tsx';
import { budgetDpr } from './pixelBudget.ts';
import { effectsFor, SOFTWARE_MEGAPIXELS } from './quality.ts';
import { Ground, Lights, Sky, usePreset } from './Surroundings.tsx';

/** What `window.__office` answers: how much the office is drawing right now. */
export interface OfficeCounters {
  frames(): number;
  calls(): number;
  triangles(): number;
  textures(): number;
  geometries(): number;
  canvas(): [number, number];
  quality(): string;
  /** The agents whose desk monitor is showing something right now. */
  screens(): string[];
}

/** Automatic quality (Governor.tsx), unless the owner switched it off or picked a level themselves. */
function AutoQuality() {
  const auto = useStore(settingsStore, (s) => s.autoQuality);
  return auto ? <Governor /> : null;
}

/** The window's size in CSS pixels, settled (a drag to resize ends before buffers are rebuilt). */
function useWindowSize(): [number, number] {
  const [size, setSize] = useState<[number, number]>([window.innerWidth, window.innerHeight]);
  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSize([window.innerWidth, window.innerHeight]), 200);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return size;
}

export function Scene() {
  const { pos } = floorplan.overview;
  const preset = usePreset();
  const effects = effectsFor(preset.effects);
  const bg = useStore(lookStore, (l) => l.worldBg);
  const [width, height] = useWindowSize();
  useEffect(() => () => setOfficeCanvas(null), []);
  if (!hasWebGL()) return <NoWebGL />;
  // Without a graphics card: a small picture, drawn softer than the page (see quality.ts).
  const software = softwareDrawing();
  const dpr = software
    ? budgetDpr(width, height, SOFTWARE_MEGAPIXELS, 1, 1, 0.5)
    : budgetDpr(width, height, preset.megapixels, preset.dpr, window.devicePixelRatio || 1);
  return (
    <div className="world-canvas">
      <Canvas
        // The canvas's own antialiasing can't be changed after it is made: a new canvas when
        // effects switch on or off.
        key={effects ? 'effects' : 'plain'}
        shadows="percentage"
        flat={effects}
        dpr={dpr}
        // Drawn when FrameLoop says so: not while hidden, slower behind another window.
        frameloop="never"
        camera={{ position: pos, fov: 40, near: 0.1, far: 400 }}
        // With effects the picture is drawn into the effects' own buffers and smoothed there
        // (SMAA), so the canvas needs no antialiasing buffers of its own; without effects it does.
        gl={{ antialias: !effects && !software, alpha: false, powerPreference: 'high-performance' }}
        onCreated={(state) => {
          state.gl.localClippingEnabled = true;
          setOfficeCanvas(state.gl.domElement);
          if (import.meta.env.DEV) (window as unknown as { __r3f?: unknown }).__r3f = state;
          // Read-only counters in every build: the performance check and problem reports read them.
          const { gl } = state;
          (window as unknown as { __office?: OfficeCounters }).__office = {
            frames: framesDrawn,
            calls: () => gl.info.render.calls,
            triangles: () => gl.info.render.triangles,
            textures: () => gl.info.memory.textures,
            geometries: () => gl.info.memory.geometries,
            canvas: () => [gl.domElement.width, gl.domElement.height],
            quality: () => worldStore.getState().quality,
            screens: litScreens,
          };
        }}
        onPointerMissed={() => selectAgent(null)}
      >
        <color attach="background" args={[bg]} />
        <FrameLoop />
        <AutoQuality />
        <Lights />
        <Suspense fallback={null}>
          <Sky />
        </Suspense>
        <Ground />
        <Building />
        <Agents />
        <MadeProps />
        <CameraRig />
        <LabelProjector />
        {effects && <Effects fine={preset.fineAO} />}
      </Canvas>
    </div>
  );
}
