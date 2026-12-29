/* גלובוס חי service worker: cache the app shell, never cache live streams/images. */
const CACHE = 'live-globe-cameras-v2';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/globe.js',
  'vendor/topojson-client.min.js', 'vendor/hls.min.js', 'vendor/countries-110m.json',
  'assets/icon.svg', 'manifest.webmanifest', 'data/countries.json', 'data/fallback-il.json'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Live data, streams and camera images: network only.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/data/cameras/')) {
    e.respondWith(fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
