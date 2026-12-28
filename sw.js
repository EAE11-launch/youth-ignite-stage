/* ==========================================================================
   YOUTH IGNITE 2026 — HARDENED NETWORK-FIRST OFFLINE SERVICE WORKER
   Only caches same-origin assets and Google Fonts; network-first when online
   ========================================================================== */

const CACHE_NAME = 'yi2026-stage-offline-v35';
const ALLOWED_ORIGINS = new Set([
  self.location.origin,
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
]);

const CORE_ASSETS = [
  './',
  './index.html',
  './stage.html',
  './console.css?v=34',
  './console.js?v=34',
  './stage.css?v=34',
  './stage.js?v=34',
  './data.js?v=34',
  './qrcode.js?v=34',
  './deckstore.js?v=34',
  './mediastore.js?v=34',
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

  let reqOrigin = '';
  try {
    reqOrigin = new URL(event.request.url).origin;
  } catch {
    return;
  }
  if (!ALLOWED_ORIGINS.has(reqOrigin)) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && (response.status === 200 || response.type === 'opaque')) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((matched) =>
          matched || caches.match(event.request, { ignoreSearch: true })
        )
      )
  );
});
