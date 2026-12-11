/* Cache only the offline shell; never cache API responses or account data. */
const CACHE = 'vizosten-shell-v32';
const SHELL = ['/', '/manifest.webmanifest', '/campaign-date.js?v=1', '/styles.css?v=28', '/boot.js?v=4', '/app.js?v=30', '/favicon.ico', '/icons/splash.jpg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-180.png', '/icons/ambient.jpg'];
const SHELL_PATHS = new Set(SHELL.map((path) => new URL(path, self.location.origin).pathname));
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/')));
    return;
  }
  if (SHELL_PATHS.has(url.pathname)) {
    event.respondWith(fetch(req).then((res) => {
      if (res.ok) caches.open(CACHE).then((cache) => cache.put(req, res.clone()));
      return res;
    }).catch(() => caches.match(req)));
  }
});
