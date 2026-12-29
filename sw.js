/* גלובוס חי service worker: the app shell and camera list work offline;
   live streams and camera images are never cached. */
const CACHE = 'live-globe-cameras-v3';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/globe.js', 'js/player.js',
  'vendor/topojson-client.min.js', 'vendor/hls.min.js', 'vendor/countries-110m.json',
  'assets/icon.svg', 'manifest.webmanifest', 'data/countries.json',
  'assets/fonts/heebo-hebrew-wght-normal.woff2', 'assets/fonts/heebo-latin-wght-normal.woff2',
  'assets/fonts/karantina-hebrew-700-normal.woff2', 'assets/fonts/karantina-latin-700-normal.woff2'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // Caches are shared by every site on this origin (the original live-globe too): touch only ours.
  e.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(k => k.startsWith('live-globe-cameras-') && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  // Network first, so an update shows up at once without bumping CACHE by hand;
  // the cached copy is only for when there is no network.
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request);
      if (res.ok && res.status === 200) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: e.request.mode === 'navigate' })
        || (e.request.mode === 'navigate' && await cache.match('./'));
      if (hit) return hit;
      throw err;
    }
  })());
});
