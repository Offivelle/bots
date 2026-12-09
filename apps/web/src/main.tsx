import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { startI18n } from './i18n/index.ts';
import { worldStore } from './state/worldStore.ts';
import { startAppearance } from './ui/appearance.ts';
import { startDesktop } from './ui/desktop.ts';
import { ErrorBoundary } from './ui/ErrorBoundary.tsx';
import { recentErrors, startErrorWatch } from './ui/errors.ts';
import { startPhoneApp } from './ui/phoneApp.ts';
import { startRefraction } from './ui/refraction.ts';
import { runtimes, targets } from './world/director.ts';
import { roomsById } from './world/floorplan.ts';
import './ui/theme.css';
import './styles.css';
import './ui/glass.css';

// Remember what goes wrong from the first moment (for "Copy details" and problem reports).
startErrorWatch();
// Theme, light/dark, accent and the Liquid Glass material, from Settings → Appearance.
startAppearance();
startRefraction();
startDesktop();
// On the phone: open from the home screen, notifications, and where they lead.
startPhoneApp();

// Deterministic camera for screenshots and links: ?cam=overview | <roomId>
const cam = new URLSearchParams(window.location.search).get('cam');
if (cam && roomsById.has(cam)) worldStore.setState({ focusRoomId: cam });
// …and ?dialog=tasks | approvals | hire … opens a panel (screenshots, shared links).
const dialog = new URLSearchParams(window.location.search).get('dialog');
if (
  dialog &&
  ['tasks', 'approvals', 'hire', 'brief', 'phone', 'vault', 'props', 'system1', 'settings'].includes(dialog)
) {
  worldStore.setState({ dialog: dialog as 'tasks' });
}

// Test/debug handle (read-only use): Playwright and the console inspect the live world through this.
declare global {
  interface Window {
    __world?: {
      store: typeof worldStore;
      runtimes: typeof runtimes;
      targets: typeof targets;
      errors: typeof recentErrors;
    };
  }
}
window.__world = { store: worldStore, runtimes, targets, errors: recentErrors };

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
// No StrictMode: its dev-only double mount makes drei <Html> labels unmount their React roots mid-render.
// The owner's language first (its words, direction and number style), then the app.
await startI18n();
createRoot(root).render(
  <ErrorBoundary name="app" scope="app">
    <App />
  </ErrorBoundary>,
);
