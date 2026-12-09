import { useEffect } from 'react';
import {
  focusRoom,
  openDialog,
  selectAgent,
  setCamera,
  setEditingAgent,
  toggleFollow,
  worldStore,
} from '../state/worldStore.ts';
import { allRooms } from '../world/floorplan.ts';

/**
 * 1–9 rooms · Esc stops following or the Tour, then back to the overview · N next agent waiting
 * for you · F follow the selected agent · T tour · ⌘, settings.
 */
export function useHotkeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ⌘, (Ctrl+, elsewhere) opens Settings, like every Mac app — even while typing.
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        openDialog('settings');
        return;
      }
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        // First Esc leaves an agent's settings, the next one stops Follow or the Tour (the
        // camera stays where it is), and the next closes their card.
        const s = worldStore.getState();
        if (s.editingAgent) {
          setEditingAgent(false);
          return;
        }
        if (s.camera !== 'free') {
          setCamera('free');
          return;
        }
        selectAgent(null);
        focusRoom(null);
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        const room = allRooms()[Number(e.key) - 1];
        if (room) focusRoom(room.id);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'f') toggleFollow();
      if (key === 't') setCamera(worldStore.getState().camera === 'tour' ? 'free' : 'tour');
      if (key === 'n') {
        const waiting = Object.values(worldStore.getState().world.agents)
          .filter((a) => a.pendingPermission)
          .sort((a, b) => (a.pendingPermission?.since ?? 0) - (b.pendingPermission?.since ?? 0));
        const current = worldStore.getState().selectedAgentId;
        const idx = waiting.findIndex((a) => a.id === current);
        const next = waiting[(idx + 1) % Math.max(1, waiting.length)];
        if (next) selectAgent(next.id, true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
