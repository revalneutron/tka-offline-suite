const CACHE_NAME = 'tka-offline-suite-v5.2';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/css/style.css?v=5.2',
  './assets/js/db.js?v=5.2',
  './assets/js/analytics.js?v=5.2',
  './data/generator_seed.js?v=5.2',
  './assets/js/exam-engine.js?v=5.2',
  './assets/js/app.js?v=5.2',
  './assets/icons/icon.svg',
  './data/sample_paket_mtk_01.json',
  './data/sample_paket_bind_01.json',
  './data/sample_paket_variasi_01.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'GET_CACHE_INFO' && event.ports && event.ports[0]) {
    caches.open(CACHE_NAME)
      .then((cache) => cache.keys())
      .then((keys) => {
        event.ports[0].postMessage({
          cacheName: CACHE_NAME,
          assetCount: keys.length,
          assets: keys.map((req) => new URL(req.url).pathname)
        });
      })
      .catch(() => {
        event.ports[0].postMessage({
          cacheName: CACHE_NAME,
          assetCount: 0,
          assets: []
        });
      });
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  const isCodeOrHtml =
    request.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css');

  // Network-first for HTML, JS, and CSS so online reloads never serve
  // mismatched HTML + stale scripts. Offline falls back cleanly to cache.
  if (isCodeOrHtml) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((matched) => {
            if (matched) return matched;
            if (request.mode === 'navigate') return caches.match('./index.html');
            return caches.match(request, { ignoreSearch: true });
          })
        )
    );
    return;
  }

  // Stale-while-revalidate for icons and JSON packages.
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
