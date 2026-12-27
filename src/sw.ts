/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { StaleWhileRevalidate, NetworkOnly } from 'workbox-strategies';

declare let self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
    })(),
  );
});
clientsClaim();

// Cache ONLY public static assets; NEVER cache sensitive Supabase REST/Storage/Auth responses
registerRoute(
  ({ request }) =>
    request.destination === 'style' ||
    request.destination === 'font' ||
    request.destination === 'image',
  new StaleWhileRevalidate({
    cacheName: 'passproof-static-assets-v9',
  }),
);

// Always require live network for Supabase APIs & verification endpoints
registerRoute(
  ({ url }) => url.hostname.includes('supabase.co') || url.pathname.startsWith('/verify/'),
  new NetworkOnly(),
);

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload: { title?: string; body?: string; url?: string; tag?: string } = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: 'REC PassProof', body: event.data.text() };
  }

  // Privacy-preserving lock-screen content (never expose sensitive student records)
  const title = payload.title || 'REC PassProof Notification';
  const options: NotificationOptions = {
    body: payload.body || 'You have a new update in PassProof. Open the app to view details.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag || 'passproof-notification',
    data: { url: payload.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data as { url?: string } | undefined)?.url || '/';
  const baseUrl = 'https://rec-od-pass.vercel.app';
  const targetUrl = rawUrl.startsWith('http')
    ? rawUrl.replace(/^http:\/\/localhost:\d+/i, baseUrl)
    : `${baseUrl}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
