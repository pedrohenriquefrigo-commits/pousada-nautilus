// Abre mesmo sem internet. Com internet, busca sempre a versão mais nova.
const CACHE = 'nautilus-16';
const FILES = ['./', 'index.html', 'config.js', 'plataforma.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('nautilus-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  // só as telas do app e as fontes; pedidos nunca ficam em cache
  const host = new URL(e.request.url).host;
  if (e.request.method !== 'GET' || (host !== location.host && !/^fonts[.](googleapis|gstatic)[.]com$/.test(host))) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
});
