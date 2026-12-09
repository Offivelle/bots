import { THREAD_STUDIO } from '@offivelle/protocol';
import { useEffect, useMemo } from 'react';
import { Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { useStore } from 'zustand';
import { worldStore } from '../../state/worldStore.ts';
import { knit, twill } from './materials.ts';
import { BASE_ROOMS, equippedThemes, themeOf } from './rooms.ts';

/** The theme each original room shows (realistic rooms are absent). Stable until one changes. */
export function useRoomThemes(): Record<string, string> {
  const key = useStore(worldStore, (s) => JSON.stringify(equippedThemes(s.world.appearance)));
  return useMemo(() => JSON.parse(key) as Record<string, string>, [key]);
}
export function useCeoTheme() {
  return useRoomThemes().ceo ?? 'realistic';
}
/** `<kind>__<room>` from the nearest named node (GLB child meshes add `_<n>` suffixes). */
function placeOf(node: Object3D) {
  for (let o: Object3D | null = node; o; o = o.parent) {
    const [kind, room] = o.name.split('__');
    const id = room?.replace(/_\d+$/, '');
    if (kind && id && BASE_ROOMS.includes(id)) return { kind, room: id, name: o.name };
  }
  return undefined;
}
/**
 * Recolour themed rooms in a GLB scene (the shell, or with `furniture` the CEO's models).
 * Clone only touched materials; never tint a material shared by another room or the GLTF cache.
 * `override` replaces the company's choices (the Collections preview).
 */
export function useRoomTheme(scene: Object3D, furniture = false, override?: Record<string, string>) {
  const equipped = useRoomThemes();
  const themes = override ?? equipped;
  const key = JSON.stringify(themes);
  useEffect(() => {
    const chosen = JSON.parse(key) as Record<string, string>;
    const restore: Array<() => void> = [];
    scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const place = placeOf(node);
      const theme = place && chosen[place.room];
      const t = theme ? themeOf(theme) : undefined;
      if (!place || !theme || !t) return;
      if (furniture) {
        // Thread Studio replaces the CEO's desk, chair, sofa and table with its own soft pieces.
        if (place.room !== 'ceo' || theme !== THREAD_STUDIO) return;
        if (/metal_office_desk|modern_arm_chair|sofa_02|modern_coffee_table|throw_pillows/.test(place.name)) {
          const shown = node.visible;
          node.userData.appearanceHidden = true;
          node.visible = false;
          restore.push(() => {
            node.visible = shown;
            delete node.userData.appearanceHidden;
          });
        }
        return;
      }
      const wall = place.kind === 'walls' || place.kind === 'accent';
      const floor = place.kind === 'floor' && t.complete;
      if (!wall && !floor) return;
      const color = floor ? t.palette.floor : place.kind === 'accent' ? t.palette.accent : t.palette.walls;
      const original = node.material;
      const originals = Array.isArray(original) ? original : [original];
      const clones = originals.map((m) => {
        const next = m.clone();
        // Keep the shared cutaway plane: clone() copies planes, which would freeze the cut.
        next.clippingPlanes = m.clippingPlanes;
        if (next instanceof MeshStandardMaterial) {
          next.color.set(color);
          next.map = null;
          next.normalMap = null;
          next.roughnessMap = null;
          next.roughness = 0.94;
          next.bumpMap = wall && t.palette.felt ? knit : twill;
          next.bumpScale = wall ? 0.005 : 0.012;
        }
        return next;
      });
      node.material = Array.isArray(original) ? clones : (clones[0] ?? original);
      restore.push(() => {
        node.material = original;
        for (const material of clones) material.dispose();
      });
    });
    return () => {
      for (const reset of restore) reset();
    };
  }, [scene, furniture, key]);
}
