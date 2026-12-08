// Cisza WRO service worker. Bump VERSION on every deploy so installed phones pick up changes.
const VERSION = 'v1';
const SHELL = 'shell-' + VERSION;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'data.json', 'manifest.webmanifest',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/leaflet-heat.js',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/leaflet-maplibre-gl.js',
  'fonts/inter-latin.woff2', 'fonts/inter-latin-ext.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

// everything, map tiles included, is same-origin: addAll is all-or-nothing, so an active worker means fully offline-ready
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const map = await fetch('map/files.json', { cache: 'no-cache' }).then(r => r.json());
    await (await caches.open(SHELL)).addAll([...FILES, ...map].map(u => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// serve the cached copy at once, refresh it in the background
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(SHELL).then(async c => {
    const key = req.mode === 'navigate' ? './' : req;
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) c.put(key, res.clone()); return res; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
