// FAMIVERSE — service worker : ouverture rapide et page claire si le Raspberry Pi n'est pas joignable.
// Les données (/api) ne sont jamais mises en cache : elles viennent toujours du serveur.
// Nom remplacé à chaque version par scripts/version-sw.mjs : l'ancien cache est alors effacé (activate).
const CACHE = 'famiverse-v1';
const SHELL = ['/offline.html', '/logo.svg', '/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    // Fichiers versionnés (leur nom change à chaque mise à jour) : on garde la copie locale.
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
  }
});
