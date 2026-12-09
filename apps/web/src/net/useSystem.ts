import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { DEMO } from '../demo/mode.ts';
import { worldStore } from '../state/worldStore.ts';
import { api, type SystemInfo } from './api.ts';

let info: SystemInfo | null = null;
let loading: Promise<SystemInfo | null> | null = null;
const listeners = new Set<() => void>();

/** Ask the daemon again (after an update, or when a panel opens). */
export function refreshSystem(): Promise<SystemInfo | null> {
  loading ??= api
    .system()
    .then((next) => {
      info = next;
      for (const l of listeners) l();
      return next;
    })
    .catch(() => info)
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Installed agent CLIs, versions, Codex sign-in and models — shared by every panel. */
export function useSystemInfo(): SystemInfo | null {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => info,
  );
  // Ask once connected: before that, a `?token=` link (how the Mac app opens) has no sign-in cookie yet.
  const live = useStore(worldStore, (s) => s.connection === 'live');
  useEffect(() => {
    if (live && !info && !DEMO) void refreshSystem();
  }, [live]);
  return value;
}
