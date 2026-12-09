import { openSwitcher } from '../hud/worlds.ts';
import { openDialog } from '../state/worldStore.ts';

/**
 * Inside the Mac app: the window has no title bar, so the glass top bar makes room for the
 * traffic lights and drags the window; Offivelle Bots → Settings… (⌘,) in the menu bar opens Settings.
 */
export function startDesktop(): void {
  const bridge = window.offivelle;
  if (!bridge?.desktop) return;
  if (bridge.platform === 'darwin') document.body.classList.add('mac-app');
  bridge.onOpenSettings?.(() => openDialog('settings'));
  bridge.onOpenReport?.(() => openDialog('report'));
  // The menu bar's "Add a company or project…".
  bridge.onOpenSwitcher?.(() => openSwitcher(true));
}
