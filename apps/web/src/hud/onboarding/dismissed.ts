/**
 * "Set up later": the owner closed the first-run screens. Remembered on this computer, so they
 * don't come back at every start; the Getting started list stays as the way back in until the
 * company is set up.
 */
const KEY = 'mw-setup-later';
let dismissed = false;

export function onboardingDismissed(): boolean {
  if (dismissed) return true;
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false; // a private window: only for this page load
  }
}

/**
 * Closing the screens (the X, a click outside) puts them away for this page load only: that can
 * happen by accident. "Set up later" is a decision, and is remembered.
 */
export function dismissOnboarding(remember = false): void {
  dismissed = true;
  if (!remember) return;
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // not remembered; still closed for this page load
  }
}
