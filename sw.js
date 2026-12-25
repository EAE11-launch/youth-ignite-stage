/* ==========================================================================
   YOUTH IGNITE 2026 — HARDENED NETWORK-FIRST OFFLINE SERVICE WORKER
   Only caches same-origin assets and Google Fonts; network-first when online
   ========================================================================== */

const CACHE_NAME = 'yi2026-stage-offline-v29';
const ALLOWED_ORIGINS = new Set([
  self.location.origin,
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
]);

const CORE_ASSETS = [
  './',
  './index.html',
  './stage.html',
  './console.css?v=28',
  './console.js?v=28',
  './stage.css?v=28',
  './stage.js?v=28',
  './data.js?v=28',
  './qrcode.js?v=28',
  './deckstore.js?v=28',
  './mediastore.js?v=28',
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
      .catch(() => caches.match(event.request))
  );
});
