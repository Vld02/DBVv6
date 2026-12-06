const LEGACY_CACHE_PREFIX = 'dbv6-static-shell-';

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter(name => name.startsWith(LEGACY_CACHE_PREFIX))
      .map(name => caches.delete(name)));
    await self.registration.unregister();
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate') return;
  event.respondWith(Promise.resolve(
    Response.redirect(new URL('../', self.registration.scope).href, 302)
  ));
});
