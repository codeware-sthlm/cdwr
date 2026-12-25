// The desk's service worker: web push only. No fetch handler and no cache, so the desk is
// served exactly as it is without it.

const worker = globalThis;

worker.addEventListener('install', () => {
  worker.skipWaiting();
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(worker.clients.claim());
});

worker.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title =
    typeof data.title === 'string' && data.title ? data.title : 'Desk';
  event.waitUntil(
    worker.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      data: { url: typeof data.url === 'string' ? data.url : '#/home' },
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      renotify: true
    })
  );
});

worker.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash =
    (event.notification.data && event.notification.data.url) || '#/home';
  const target =
    worker.registration.scope + (hash.startsWith('#') ? hash : '#' + hash);
  event.waitUntil(
    worker.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windows) => {
        const client = windows[0];
        if (!client) return worker.clients.openWindow(target);
        await client.focus();
        if (typeof client.navigate === 'function') {
          try {
            await client.navigate(target);
            return;
          } catch {
            // Falls through to the message
          }
        }
        client.postMessage({ url: hash });
      })
  );
});
