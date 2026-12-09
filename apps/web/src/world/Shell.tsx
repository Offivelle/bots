import { useFrame } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import {
  type InstancedMesh,
  type Material,
  type Mesh,
  type MeshStandardMaterial,
  type Object3D,
  Plane,
  Vector3,
} from 'three';
import { useStore } from 'zustand';
import { loadingStore } from '../state/loading.ts';
import { settingsStore, worldPreset } from '../state/settings.ts';
import { worldStore } from '../state/worldStore.ts';
import { useRoomTheme } from './common-thread/useRoomTheme.ts';
import { deskCanvas, watchDesk } from './DeskScreens.tsx';
import { useModel } from './gltf.ts';

// `?v=` changes with rebuilt art, so browser caches pick up the new files.
export const SHELL_URL = '/assets/world/shell.glb?v=3';
export const FURNITURE_URL = '/assets/world/furniture.glb?v=3';
/** Books, plants, clocks, frames… (scripts/split-decor.ts): loaded after the office shows. */
export const DECOR_URL = '/assets/world/decor.glb?v=3';

/** Above this camera height the building is shown as a cutaway model; below it, as real rooms. */
const CUTAWAY_CAMERA_Y = 4;
const CUT_HEIGHT = 1.2;

/** Shared clipping plane: keeps everything below `constant` (y ≤ 1.2 in cutaway, everything otherwise). */
export const cutPlane = new Plane(new Vector3(0, -1, 0), CUT_HEIGHT);
export const cutaway = { active: true };

type Kind =
  | 'floor'
  | 'ceiling'
  | 'walls'
  | 'glass'
  | 'frames'
  | 'lights'
  | 'accent'
  | 'corridor-end-west'
  | 'other';

/** Node names are `<kind>__<room>` (three.js strips ':' from names, so Blender uses '__'). */
function kindOf(name: string): Kind {
  const head = name.split('__')[0] ?? '';
  if (name.startsWith('corridor-end-west')) return 'corridor-end-west';
  if (['floor', 'ceiling', 'walls', 'glass', 'frames', 'lights', 'accent'].includes(head))
    return head as Kind;
  return 'other';
}

function isAncestor(parent: Object3D, child: Object3D): boolean {
  for (let p = child.parent; p; p = p.parent) if (p === parent) return true;
  return false;
}

function meshes(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh);
  });
  return out;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/**
 * The realistic building exported from Blender (scripts/blender/build_world.py).
 * Node names are the contract: floor__/ceiling__/walls__/glass__/frames__/lights__/accent__<room>.
 */
export function Shell() {
  const { scene: source } = useModel(SHELL_URL);
  const scene = useMemo(() => source.clone(true), [source]);
  useRoomTheme(scene);
  const extended = useStore(worldStore, (s) => Object.keys(s.world.customRooms).length > 0);

  const parts = useMemo(() => {
    const hideInCutaway: Object3D[] = [];
    const wallCasters: Mesh[] = [];
    let westEnd: Object3D | null = null;
    for (const mesh of meshes(scene)) {
      const kind = kindOf(mesh.name);
      switch (kind) {
        case 'floor':
          mesh.receiveShadow = true;
          break;
        case 'walls':
        case 'frames':
        case 'accent':
        case 'corridor-end-west':
          mesh.receiveShadow = true;
          for (const m of materialsOf(mesh)) m.clippingPlanes = [cutPlane];
          // Shadow passes ignore the cut, so cut walls would cast full-height shadows:
          // walls only cast shadows in the interior (non-cutaway) view.
          wallCasters.push(mesh);
          mesh.castShadow = !cutaway.active;
          if (kind === 'corridor-end-west') westEnd = mesh;
          break;
        case 'glass':
          for (const m of materialsOf(mesh)) {
            m.clippingPlanes = [cutPlane];
            m.depthWrite = false;
          }
          mesh.renderOrder = 2;
          break;
        case 'ceiling':
        case 'lights':
          hideInCutaway.push(mesh);
          mesh.visible = !cutaway.active;
          break;
      }
    }
    return { hideInCutaway, wallCasters, westEnd: westEnd as Object3D | null };
  }, [scene]);

  // Once departments extend the building west, the corridor continues through the old end wall.
  useEffect(() => {
    if (parts.westEnd) parts.westEnd.visible = !extended;
  }, [parts, extended]);

  useFrame(({ camera }) => {
    const cut = camera.position.y > CUTAWAY_CAMERA_Y;
    if (cut === cutaway.active) return;
    cutaway.active = cut;
    cutPlane.constant = cut ? CUT_HEIGHT : 1e4;
    for (const o of parts.hideInCutaway) o.visible = !cut;
    for (const m of parts.wallCasters) m.castShadow = !cut;
  });

  return <primitive object={scene} />;
}

/** Graphics quality: show decorations never / only inside rooms / always, with or without shadows. */
function useDecorQuality(decor: Object3D[]) {
  const state = useRef<{ shown: boolean; shadows: boolean } | null>(null);
  useFrame(() => {
    const q = worldPreset();
    const shown = q.decor === 'always' || (q.decor === 'rooms' && !cutaway.active);
    if (state.current?.shown === shown && state.current.shadows === q.decorShadows) return;
    state.current = { shown, shadows: q.decorShadows };
    for (const d of decor) {
      d.visible = shown && !d.userData.appearanceHidden;
      d.traverse((o) => {
        if ((o as Mesh).isMesh) (o as Mesh).castShadow = q.decorShadows;
      });
    }
  });
}

const THIN_PARTS = new Set(['screen_glow', 'screen_bezel', 'trackpad', 'anodized_dark']);

/** Screen brightness by what the desk's owner is doing. */
const SCREEN_GLOW = { working: 1.7, thinking: 1.5, waiting: 1.2, idle: 1.0, offline: 0.15 } as const;

export function Furniture() {
  const { scene: source } = useModel(FURNITURE_URL);
  const scene = useMemo(() => source.clone(true), [source]);
  useRoomTheme(scene, true);
  // The screens modelled into a room (material "screen_glow"; today the CEO's laptop and monitor)
  // show what the agent sitting there is really making, like every other desk's monitor.
  const display = useMemo(() => deskCanvas(false), []);
  const lit = useRef(false);
  useEffect(() => () => display.texture.dispose(), [display]);
  useEffect(() => {
    // Dark until there is something to show.
    display.ctx.fillStyle = '#0b1016';
    display.ctx.fillRect(0, 0, display.ctx.canvas.width, display.ctx.canvas.height);
    display.texture.needsUpdate = true;
    return watchDesk('ceo', display.ctx, (drawn) => {
      lit.current = drawn;
      if (!drawn) {
        display.ctx.fillStyle = '#0b1016';
        display.ctx.fillRect(0, 0, display.ctx.canvas.width, display.ctx.canvas.height);
      }
      display.texture.needsUpdate = true;
    });
  }, [display]);
  // Decorations (books, plants, clocks…): named "…__d<n>" by the build, or shared (instanced).
  const decor = useMemo(() => {
    const out: Object3D[] = [];
    scene.traverse((o) => {
      if (/__d\d/.test(o.name) || (o as InstancedMesh).isInstancedMesh) out.push(o);
    });
    return out.filter((o) => !out.some((p) => p !== o && isAncestor(p, o)));
  }, [scene]);
  const screens = useMemo(() => {
    const out: MeshStandardMaterial[] = [];
    for (const mesh of meshes(scene)) {
      const mat = mesh.material as MeshStandardMaterial;
      // Thin details (keys, trackpad, bezels) cast no visible shadow; skip their shadow pass.
      mesh.castShadow = !THIN_PARTS.has(mat?.name ?? '');
      mesh.receiveShadow = true;
      if (mat?.name === 'screen_glow' && mesh.name.startsWith('model__ceo__')) {
        mesh.castShadow = false;
        const own = mat.clone();
        own.color.set('#000000');
        own.emissive.set('#ffffff');
        own.emissiveMap = display.texture;
        own.roughness = 0.15;
        mesh.material = own;
        out.push(own);
      }
    }
    return out;
  }, [scene, display]);
  useDecorQuality(decor);
  useFrame((state) => {
    if (screens.length === 0) return;
    const ceo = Object.values(worldStore.getState().world.agents).find((a) => a.positionId === 'ceo');
    // A screen with something on it is always readable; an empty one glows faintly while its owner is there.
    const target = lit.current ? 1.15 : SCREEN_GLOW[ceo?.status ?? 'offline'] * 0.25;
    // A soft flicker while working, as content changes on screen.
    const live = ceo?.status === 'working' ? Math.sin(state.clock.elapsedTime * 3.1) * 0.12 : 0;
    for (const m of screens) {
      m.emissiveIntensity += (target + live - m.emissiveIntensity) * 0.08;
    }
  });
  return <primitive object={scene} />;
}

/** The decorations file: everything in it is decor (themes may hide some, e.g. Thread Studio's pillows). */
function Decor() {
  const { scene: source } = useModel(DECOR_URL);
  const scene = useMemo(() => {
    const clone = source.clone(true);
    for (const mesh of meshes(clone)) mesh.receiveShadow = true;
    return clone;
  }, [source]);
  useRoomTheme(scene, true);
  const decor = useMemo(() => scene.children.slice(), [scene]);
  useDecorQuality(decor);
  return <primitive object={scene} />;
}

/** Decorations come once the office is showing — and never when they are switched off. */
export function LaterDecor() {
  const shown = useStore(loadingStore, (s) => s.officeShown);
  const quality = useStore(worldStore, (s) => s.quality);
  const tweaks = useStore(settingsStore, (s) => s.tweaks);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tweaks is read inside worldPreset
  const off = useMemo(() => worldPreset(quality).decor === 'never', [quality, tweaks]);
  if (!shown || off) return null;
  return (
    <Suspense fallback={null}>
      <Decor />
    </Suspense>
  );
}
