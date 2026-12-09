import { lazy, Suspense, useEffect } from 'react';
import { useStore } from 'zustand';
import { openDialog, worldStore } from '../state/worldStore.ts';
import { onboardingDismissed } from './onboarding/dismissed.ts';

const DialogPanel = lazy(() => import('./DialogPanels.tsx'));

export function Dialogs() {
  const dialog = useStore(worldStore, (s) => s.dialog);
  const needsWelcome = useStore(
    worldStore,
    // The live world decides (in replay, `world` is the past).
    (s) => s.connection === 'live' && !s.replay && s.world.seq > 0 && !s.world.company.onboarded,
  );
  useEffect(() => {
    if (needsWelcome && !onboardingDismissed() && worldStore.getState().dialog === null)
      openDialog('onboarding');
  }, [needsWelcome]);
  if (!dialog) return null;
  return (
    <Suspense fallback={null}>
      <DialogPanel dialog={dialog} />
    </Suspense>
  );
}
