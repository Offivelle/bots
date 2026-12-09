import { openDialog, selectAgent, type WorldStore, worldStore } from '../state/worldStore.ts';

/** Windows a link (a notification, ?dialog=…) may open. */
const LINKABLE = new Set(['tasks', 'approvals', 'settings', 'brief', 'vault']);

/** Opens what a notification points at: "/?dialog=approvals" or "/?agent=<id>". */
function follow(href: string) {
  const url = new URL(href, window.location.origin);
  const dialog = url.searchParams.get('dialog');
  const agent = url.searchParams.get('agent');
  if (dialog && LINKABLE.has(dialog)) openDialog(dialog as NonNullable<WorldStore['dialog']>);
  if (agent) selectAgent(agent);
}

/**
 * Offivelle Bots on the phone: the service worker (open from the home screen, notifications) where the
 * browser allows it (https, or this Mac), and the places notifications open.
 */
export function startPhoneApp(): void {
  const agent = new URLSearchParams(window.location.search).get('agent');
  if (agent) worldStore.setState({ selectedAgentId: agent });
  const desktop = !!(window as { offivelle?: { desktop?: boolean } }).offivelle?.desktop;
  if (!import.meta.env.PROD || desktop || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  navigator.serviceWorker.addEventListener('message', (e) => {
    const msg = e.data as { t?: string; url?: string } | undefined;
    if (msg?.t === 'open' && msg.url) follow(msg.url);
  });
}

/** This browser can get notifications (iPhone: only once added to the Home Screen). */
export function canNotify(): boolean {
  return (
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Asks this phone for notifications and tells the Mac where to send them. */
export async function turnOnNotifications(): Promise<void> {
  if (!canNotify()) throw new Error('This browser can’t get notifications here.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications were not allowed on this phone.');
  const reg = await navigator.serviceWorker.ready;
  const res = await fetch('/v1/push/key', { credentials: 'same-origin' });
  if (!res.ok) throw new Error('This Offivelle Bots can’t send notifications.');
  const { key } = (await res.json()) as { key: string };
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  let sub: PushSubscription;
  try {
    sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
  } catch (err) {
    const msg = String((err as Error).message);
    throw new Error(
      /permission|denied/i.test(msg)
        ? 'Notifications are blocked for Offivelle Bots — allow them in this device’s settings, then try again.'
        : `This browser couldn’t sign up for notifications (${msg.slice(0, 80)}).`,
    );
  }
  const saved = await fetch('/v1/push/subscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), device: navigator.platform || 'Phone' }),
  });
  if (!saved.ok)
    throw new Error(((await saved.json()) as { error?: string }).error ?? 'Couldn’t save this phone.');
}

/** Whether this phone already gets notifications. */
export async function notificationsOn(): Promise<boolean> {
  if (!canNotify() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}
