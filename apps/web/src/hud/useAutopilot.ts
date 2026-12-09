import { useEffect } from 'react';
import { settingsStore } from '../state/settings.ts';
import { type CameraMode, worldStore } from '../state/worldStore.ts';

const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'touchstart', 'keydown'] as const;
const TYPING = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file']);

/** Someone is typing, or a dialog is open: the camera stays put. */
function busy(): boolean {
  const s = worldStore.getState();
  if (s.dialog || s.placingPropId || document.querySelector('[aria-modal="true"]')) return true;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !TYPING.has((el as HTMLInputElement).type);
}

/**
 * Autopilot: when nobody has touched the mouse, keys or screen for a while (Settings → World →
 * Camera), the Tour starts by itself — or, with someone's chat open, the camera follows them.
 * The screen goes quiet (bars and panels fade) and the first input hands control straight back,
 * leaving the camera where it is.
 */
export function useAutopilot(): void {
  useEffect(() => {
    let last = performance.now();
    /** The camera mode before autopilot, restored when the owner is back. */
    let before: CameraMode = 'free';

    const wake = (): boolean => {
      const s = worldStore.getState();
      if (!s.autopilot) return false;
      worldStore.setState({
        autopilot: false,
        camera: before,
        caption: before === 'tour' ? s.caption : null,
      });
      return true;
    };
    const onInput = (e: Event) => {
      // A still mouse can still send a move (the page changed under it): only real moves count.
      if (e instanceof PointerEvent && e.type === 'pointermove' && e.pointerType === 'mouse') {
        if (Math.abs(e.movementX) + Math.abs(e.movementY) < 2) return;
      }
      last = performance.now();
      // The key that wakes the screen doesn't also do something (like Esc flying to the overview).
      if (wake() && e.type === 'keydown') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    const tick = () => {
      // The Chat view has no camera to send on a tour, and its panels must not fade away.
      if (settingsStore.getState().view === 'chat') return;
      const delay = settingsStore.getState().autopilotDelay;
      const s = worldStore.getState();
      if (!delay || s.autopilot || performance.now() - last < delay * 1000 || busy()) return;
      before = s.camera;
      const chat = !!(s.selectedAgentId && s.world.agents[s.selectedAgentId]);
      // Already following or touring: keep it, just go quiet.
      const camera: CameraMode =
        s.camera === 'tour' || (s.camera === 'follow' && chat) ? s.camera : chat ? 'follow' : 'tour';
      if (camera === 'tour' && before === 'follow') before = 'free';
      worldStore.setState({ autopilot: true, camera });
    };

    for (const type of INPUTS) {
      window.addEventListener(type, onInput, { capture: true, passive: type !== 'keydown' });
    }
    const timer = window.setInterval(tick, 1000);
    return () => {
      for (const type of INPUTS) window.removeEventListener(type, onInput, { capture: true });
      window.clearInterval(timer);
    };
  }, []);

  // The quiet screen: most of the HUD fades (styles.css, :root[data-ambient]).
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const on = worldStore.getState().autopilot && settingsStore.getState().quietAutopilot;
      const value = on ? 'on' : 'off';
      if (root.dataset.ambient !== value) root.dataset.ambient = value;
    };
    apply();
    const offWorld = worldStore.subscribe(apply);
    const offSettings = settingsStore.subscribe(apply);
    return () => {
      offWorld();
      offSettings();
      root.dataset.ambient = 'off';
    };
  }, []);
}
