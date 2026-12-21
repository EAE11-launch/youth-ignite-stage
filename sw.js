/* ==========================================================================
   YOUTH IGNITE 2026 — OFFLINE SERVICE WORKER
   Caches the entire LED Wall Controller, Stage Display & Fonts for zero-Wi-Fi use
   ========================================================================== */

const CACHE_NAME = 'yi2026-stage-offline-v3';
const CORE_ASSETS = [
  './',
  './index.html',
  './stage.html',
  './console.css',
  './console.js',
  './stage.css',
  './stage.js',
  './data.js',
  './qrcode.js',
  './deckstore.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && (response.status === 200 || response.type === 'opaque')) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
