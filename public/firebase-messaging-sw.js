/* KON AIR / PROJECT AIR 1:2 — Root-Scope Push & FCM Service Worker */
/* Handles Firebase Cloud Messaging / Web Push payloads without external CDN imports. */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function sanitizeRelativeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin !== self.location.origin) return '/';
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return '/';
  }
}

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json() || {};
    } catch {
      try {
        payload = { notification: { title: 'PROJECT AIR 1:2', body: event.data.text() } };
      } catch {
        payload = {};
      }
    }
  }

  const notif = payload.notification || {};
  const data = payload.data || {};

  const title =
    typeof notif.title === 'string' && notif.title.trim()
      ? notif.title.trim()
      : typeof data.title === 'string' && data.title.trim()
      ? data.title.trim()
      : 'PROJECT AIR 1:2';

  const body =
    typeof notif.body === 'string'
      ? notif.body
      : typeof data.body === 'string'
      ? data.body
      : 'You have a new institute notification.';

  const icon = sanitizeRelativeUrl(notif.icon || data.icon || '/favicon.ico');
  const targetUrl = sanitizeRelativeUrl(data.url || (payload.fcmOptions && payload.fcmOptions.link) || '/');
  const tag = typeof data.notifId === 'string' && data.notifId ? data.notifId : 'kon-air-alert';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      badge: '/favicon.ico',
      tag,
      renotify: false,
      data: {
        url: targetUrl,
        category: typeof data.category === 'string' ? data.category : 'system',
        notifId: typeof data.notifId === 'string' ? data.notifId : '',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeRelativeUrl(event.notification.data && event.notification.data.url);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.focus();
          if ('postMessage' in client) {
            client.postMessage({
              type: 'KON_AIR_NOTIFICATION_CLICK',
              data: event.notification.data || {},
            });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
