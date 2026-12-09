import { createStore } from 'zustand/vanilla';

/** Whether the opening screen is gone (the office is showing): later downloads wait for it. */
export const loadingStore = createStore<{ officeShown: boolean }>(() => ({ officeShown: false }));

export function markOfficeShown(): void {
  if (!loadingStore.getState().officeShown) loadingStore.setState({ officeShown: true });
}
