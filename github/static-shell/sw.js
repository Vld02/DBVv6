const CACHE_NAME = 'dbv6-static-shell-v7';
const SHELL_URLS = [
  './index.html',
  './client-config.js',
  './bootstrap.js',
  './bridge-client.js',
  './edit-rules.js',
  './app.js',
  './assets/background-water.webp',
  './sw.js'
];
const SHELL_PATHS = new Set(
  SHELL_URLS.map(path => new URL(path, self.registration.scope).pathname)
);
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const LEGACY_SHELL_PATH = new URL('./static-shell/', self.registration.scope).pathname;
const LEGACY_SHELL_PATH_WITHOUT_SLASH = LEGACY_SHELL_PATH.replace(/\/$/, '');
const SHELL_INDEX_URL = new URL('./index.html', self.registration.scope).href;
const SHELL_INDEX_PATH = new URL(SHELL_INDEX_URL).pathname;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('dbv6-static-shell-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const scopeUrl = new URL(self.registration.scope);

  if (url.origin !== self.location.origin) return;

  // Навигацию к оболочке обрабатываем до проверки обычных asset-путей:
  // браузер может открыть GitHub Pages URL как со завершающим "/", так и без него.
  if (request.mode === 'navigate' &&
      (url.pathname === LEGACY_SHELL_PATH_WITHOUT_SLASH ||
       url.pathname.startsWith(LEGACY_SHELL_PATH))) {
    event.respondWith(Promise.resolve(
      Response.redirect(new URL('./', self.registration.scope).href, 302)
    ));
    return;
  }

  if (request.mode === 'navigate' &&
      url.pathname.startsWith(scopeUrl.pathname)) {
    event.respondWith(
      caches.match(SHELL_INDEX_URL).then(cached => cached || fetch(request))
    );

    // Фоновое обновление index.html выполняется только при наличии сети.
    event.waitUntil(
      fetch(SHELL_INDEX_URL)
        .then(response => {
          if (!response.ok) throw new Error('Shell refresh failed');
          return caches.open(CACHE_NAME)
            .then(cache => cache.put(SHELL_INDEX_URL, response));
        })
        .catch(() => undefined)
    );
    return;
  }

  // Кэшируем только конкретные статические файлы внутри scope.
  // Query-параметры, неизвестные пути и внешние домены не сохраняются.
  if (!url.pathname.startsWith(scopeUrl.pathname) ||
      url.search ||
      !SHELL_PATHS.has(url.pathname)) {
    return;
  }

  const refreshPromise = fetch(request)
    .then(response => {
      if (response.ok) {
        return caches.open(CACHE_NAME)
          .then(cache => cache.put(request, response.clone()));
      }
      return undefined;
    })
    .catch(() => undefined);

  event.waitUntil(refreshPromise);

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    return refreshPromise.then(async () => {
      const updated = await caches.match(request);
      return updated || fetch(request);
    });
  })());
});
