// Service worker: guarda la app en el aparato para que abra sin internet.
// Cambie VERSION cada vez que publique cambios para que los aparatos se actualicen.
const VERSION = 'caja-v10';
const PROPIOS = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
  'img/platos.webp', 'img/desayunos.webp', 'img/bocas.webp', 'img/bebidas.webp', 'img/postres.webp', 'img/otros.webp', 'img/portada.webp'];
const EXTERNOS = ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(PROPIOS);
    for (const u of EXTERNOS) { try { await c.add(new Request(u, { mode: 'cors' })); } catch (err) { } }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('supabase.in')) return; // datos: siempre a la red
  const propio = url.origin === self.location.origin;
  if (propio) {
    // Primero la red (para recibir actualizaciones); si no hay o tarda, la copia guardada.
    e.respondWith((async () => {
      const c = await caches.open(VERSION);
      try {
        const r = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('lento')), 3500))]);
        if (r.ok) { c.put(req, r.clone()); if (req.mode === 'navigate') c.put('./', r.clone()); }
        return r;
      } catch (err) {
        return (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match('./') : Response.error());
      }
    })());
  } else if (url.hostname.includes('jsdelivr.net') || url.hostname.includes('fonts.g')) {
    // Librería y letras: primero la copia guardada.
    e.respondWith((async () => {
      const c = await caches.open(VERSION);
      const hit = await c.match(req);
      if (hit) return hit;
      try { const r = await fetch(req); if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }
      catch (err) { return Response.error(); }
    })());
  }
});
