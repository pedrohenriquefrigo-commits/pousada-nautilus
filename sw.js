// Abre mesmo sem internet. Com internet, busca sempre a versão mais nova.
const CACHE = 'nautilus-18';
const FILES = ['./', 'index.html', 'config.js', 'plataforma.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('nautilus-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  // só as telas do app e as fontes; pedidos nunca ficam em cache
  const host = new URL(e.request.url).host;
  if (e.request.method !== 'GET' || (host !== location.host && !/^fonts[.](googleapis|gstatic)[.]com$/.test(host))) return;
  const rede = fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  });
  const copia = () => caches.match(e.request, { ignoreSearch: true });
  e.waitUntil(rede.catch(() => {}));
  e.respondWith(Promise.race([rede, new Promise((ok, no) => setTimeout(no, 4000))])
    .catch(async () => (await copia()) || rede.catch(() => Response.error())));
});
