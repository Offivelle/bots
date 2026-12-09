import type { Room } from '@offivelle/protocol';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { worldStore } from '../state/worldStore.ts';
import { floorplan, setCustomRooms } from './floorplan.ts';

// Keep the live room lookups in step with the world: a new department's room exists
// for the director and the router before React even re-renders.
let lastCustom = worldStore.getState().world.customRooms;
worldStore.subscribe((s) => {
  if (s.world.customRooms === lastCustom) return;
  lastCustom = s.world.customRooms;
  setCustomRooms(Object.values(lastCustom));
});

/** Every room in the building, for rendering. Re-renders only when rooms are added or removed. */
export function useRooms(): Room[] {
  const custom = useStore(worldStore, (s) => s.world.customRooms);
  return useMemo(() => [...floorplan.rooms, ...Object.values(custom)], [custom]);
}
