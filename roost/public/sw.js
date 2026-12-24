/* Roost service worker: app shell only. API responses always go to the network. */
const CACHE = 'roost-shell-v2';
const SHELL = [
  '/', '/index.html', '/styles.css', '/app.js', '/api.js', '/ui.js', '/i18n.js',
  '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png',
  '/fonts/dm-sans-400.ttf', '/fonts/dm-sans-500.ttf', '/fonts/dm-sans-600.ttf',
  '/fonts/fraunces-400.ttf', '/fonts/fraunces-600.ttf',
];

self.addEventListener('install', (event) => {
  const files = SHELL.map(path => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/healthz' || url.pathname === '/readyz') return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
      return response;
    }).catch(() => caches.match('/index.html')));
    return;
  }
  // Revalidate code and translations on upgrades instead of reusing the browser's old HTTP cache.
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
    }
    return response;
  })));
});
