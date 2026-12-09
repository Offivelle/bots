import { Environment, useEnvironment } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { type AmbientLight, Color, type DirectionalLight, Fog, type HemisphereLight, Object3D } from 'three';
import { useStore } from 'zustand';
import { settingsStore, worldPreset } from '../state/settings.ts';
import { worldStore } from '../state/worldStore.ts';
import { lookStore } from '../ui/appearance.ts';
import { type Daylight, daylightAt, localHour } from './daylight.ts';
import { floorplan } from './floorplan.ts';
import { cutaway } from './Shell.tsx';

/**
 * Around the office: the light of the day, the city sky and the ground. Shared by the app's world
 * (Scene.tsx) and the website's live office (src/site/office.tsx).
 */

const HDRI_URL = '/assets/hdri/canary_wharf_1k.hdr';

/** The effective world settings (quality preset + the owner's tweaks), re-read when either changes. */
export function usePreset() {
  const quality = useStore(worldStore, (s) => s.quality);
  const tweaks = useStore(settingsStore, (s) => s.tweaks);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tweaks is read inside worldPreset
  return useMemo(() => worldPreset(quality), [quality, tweaks]);
}

/** Sun (or moon), sky and the office's own lamps, following the owner's local time of day. */
export function Lights() {
  const { w, d } = floorplan.size;
  const target = useMemo(() => {
    const o = new Object3D();
    o.position.set(w / 2, 0, d / 2);
    return o;
  }, [w, d]);
  const sun = useRef<DirectionalLight>(null);
  const hemi = useRef<HemisphereLight>(null);
  const lamps = useRef<AmbientLight>(null);
  const lastHour = useRef(-1);
  const preset = usePreset();
  // A new shadow-map size only takes effect once the old map is let go.
  useEffect(() => {
    const light = sun.current;
    if (!light) return;
    light.shadow.map?.dispose();
    light.shadow.map = null as unknown as typeof light.shadow.map;
    light.shadow.mapSize.set(preset.shadowMap, preset.shadowMap);
  }, [preset.shadowMap]);
  useFrame(() => {
    const hour = localHour();
    if (Math.abs(hour - lastHour.current) < 1 / 60) return; // update once a minute
    lastHour.current = hour;
    const light = daylightAt(hour);
    daylight.current = light;
    if (sun.current) {
      // The sun travels east → south → west over the day, low in the morning and evening.
      const angle = Math.PI * (0.15 + 0.7 * light.arc);
      const height = 12 + 34 * light.sun;
      sun.current.position.set(w / 2 + Math.cos(angle) * 40, height, d / 2 + 18 + Math.sin(angle) * 14);
      sun.current.color.copy(light.sunColor);
      sun.current.intensity = light.sunIntensity;
    }
    if (hemi.current) hemi.current.intensity = light.hemiIntensity;
    if (lamps.current) lamps.current.intensity = 0.35 * light.lamps;
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={['#fff6ea', '#6b5d4f', 0.45]} />
      <ambientLight ref={lamps} color="#ffd9a8" intensity={0} />
      <primitive object={target} />
      <directionalLight
        ref={sun}
        target={target}
        color="#fff3e2"
        position={[w / 2 + 18, 40, d / 2 + 26]}
        intensity={3.1}
        castShadow={preset.shadows}
        shadow-camera-left={-40}
        shadow-camera-right={40}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
        shadow-camera-near={1}
        shadow-camera-far={120}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
      />
    </>
  );
}

/**
 * Image-based lighting from a real city sky (the website passes its own, smaller copy). From above
 * (cutaway) the world sits on a dark table like an architect's model; inside the rooms the city
 * shows through the windows.
 */
export function Sky({ url = HDRI_URL }: { url?: string }) {
  const env = useEnvironment({ files: url });
  const scene = useThree((s) => s.scene);
  // The table under the model follows the theme (Settings → Appearance).
  const bg = useStore(lookStore, (l) => l.worldBg);
  const looks = useMemo(() => ({ color: new Color(bg), fog: new Fog(bg, 70, 170) }), [bg]);
  useFrame(() => {
    const outside = cutaway.active;
    const background = outside ? looks.color : env;
    if (scene.background !== background) {
      scene.background = background;
      scene.fog = outside ? looks.fog : null;
    }
    // The city through the windows and its light on the office dim at night.
    const light = daylight.current;
    scene.backgroundIntensity = outside ? 1 : light.backgroundIntensity;
    scene.environmentIntensity = light.envIntensity;
  });
  return <Environment map={env} environmentIntensity={0.6} />;
}

/** The current outdoor light, shared by the lights and the sky. */
const daylight: { current: Daylight } = { current: daylightAt(localHour()) };

/** The ground plane around the building, a little darker than the theme's table. */
export function Ground() {
  const bg = useStore(lookStore, (l) => l.worldBg);
  const color = useMemo(() => new Color(bg).multiplyScalar(0.82), [bg]);
  return (
    <mesh
      position={[floorplan.size.w / 2, -0.13, floorplan.size.d / 2]}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow
    >
      <planeGeometry args={[220, 160]} />
      <meshStandardMaterial color={color} roughness={1} />
    </mesh>
  );
}
