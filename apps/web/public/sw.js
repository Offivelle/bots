/*
 * Offivelle Bots on the phone (installed from the home screen):
 * - opens fast: the app's code is kept here, the page is checked online first;
 * - notifications from the team: requests, questions, finished work — with Approve / Deny right
 *   on a request where the phone shows buttons (Android); a tap opens the right place.
 * Talking to the team always goes to the Mac (/v1 is never cached).
 */
const CACHE = 'offivelle-1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

/** Built files have a hash in their name, versioned models a ?v=: they never change. */
const lasting = (url) =>
  /\/assets\/[^/]+-[\w-]{6,}\.(js|css)$/.test(url.pathname) || url.searchParams.has('v');

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/v1/'))
    return;
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          if (fresh.ok) (await caches.open(CACHE)).put('/', fresh.clone());
          return fresh;
        } catch {
          return (await caches.match('/')) ?? Response.error();
        }
      })(),
    );
    return;
  }
  if (lasting(url)) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) (await caches.open(CACHE)).put(request, res.clone());
        return res;
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  let note = {};
  try {
    note = event.data ? event.data.json() : {};
  } catch {
    note = { title: 'Offivelle Bots', body: event.data ? event.data.text() : '' };
  }
  const actions = note.approvalId
    ? [
        { action: 'approve', title: 'Approve' },
        { action: 'deny', title: 'Deny' },
      ]
    : [];
  event.waitUntil(
    self.registration.showNotification(note.title || 'Offivelle Bots', {
      body: note.body || '',
      tag: note.tag,
      renotify: true,
      requireInteraction: !!note.urgent,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: note.url || '/', approvalId: note.approvalId, card: note.card },
      actions,
    }),
  );
});

async function openApp(url) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const win of windows) {
    if ('focus' in win) {
      await win.focus();
      win.postMessage({ t: 'open', url });
      return;
    }
  }
  await self.clients.openWindow(url);
}

self.addEventListener('notificationclick', (event) => {
  const note = event.notification;
  const { url, approvalId, card } = note.data || {};
  note.close();
  if (approvalId && (event.action === 'approve' || event.action === 'deny')) {
    event.waitUntil(
      (async () => {
        const res = await fetch(`/v1/approvals/${encodeURIComponent(approvalId)}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          // The card ties the answer to this one request, as shown; an old one can't approve.
          body: JSON.stringify({ decision: event.action, ...(card ? { card } : {}) }),
        }).catch(() => null);
        if (res?.ok) {
          // High risk: approved here, it still waits for a confirm on the Mac.
          const decided = await res.json().catch(() => ({}));
          const title =
            event.action !== 'approve'
              ? 'Declined'
              : decided.status === 'pending'
                ? 'Approved here — confirm it on the Mac'
                : 'Approved';
          await self.registration.showNotification(title, {
            body: note.body,
            tag: note.tag,
            silent: true,
            icon: '/icons/icon-192.png',
            badge: '/icons/badge-96.png',
          });
        } else {
          await openApp(url || '/');
        }
      })(),
    );
    return;
  }
  event.waitUntil(openApp(url || '/'));
});
