/* ==========================================================================
   YOUTH IGNITE 2026 — NETWORK-FIRST OFFLINE SERVICE WORKER
   Always fetches fresh updates when online; falls back to cache when offline
   ========================================================================== */

const CACHE_NAME = 'yi2026-stage-offline-v9';
const CORE_ASSETS = [
  './',
  './index.html',
  './stage.html',
  './console.css?v=9',
  './console.js?v=9',
  './stage.css?v=9',
  './stage.js?v=9',
  './data.js?v=9',
  './qrcode.js?v=9',
  './deckstore.js?v=9',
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

  // Network-first: always get latest version when online, cache for offline use
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && (response.status === 200 || response.type === 'opaque')) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
