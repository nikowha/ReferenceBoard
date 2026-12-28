// Garde l'app elle-même disponible sans réseau. Les images sont dans IndexedDB, pas ici.
// VERSION est calculée par « npm run release » : ne pas la modifier à la main.
const VERSION = '4d69d70c79d6';
const FILES = {
  './': 'abe3f2dba250',
  'style.css': 'a814f4a51ca8',
  'manifest.webmanifest': '7abfe9690360',
  'icons/apple-touch-icon.png': '3521b259c6b3',
  'icons/icon-192.png': 'de70707758b8',
  'icons/icon-512.png': '29a60effdb49',
  'icons/icon-maskable-512.png': '56d174daf738',
  'js/cloud.js': '6f7664069ed4',
  'js/cloudbase.js': '09e07ccf019a',
  'js/config.js': '6374e2971bd6',
  'js/db.js': 'fe4c6979b618',
  'js/dropbox.js': '49396c84af54',
  'js/gdrive.js': '11f6296239cd',
  'js/geom.js': 'c8db555c0b24',
  'js/guard.js': 'c4ede9d606a7',
  'js/images.js': '07f3b84c301d',
  'js/main.js': 'cde411d3c9fc',
  'js/model.js': '0dcc97be95f3',
  'js/store.js': '8678ff338b82',
  'js/sync.js': 'e528a07e5a00',
  'js/ui.js': 'b3bfd0ade345',
  'js/view.js': '0277b138d57e',
};
const NAME = 'referenceboard-' + VERSION;

// Versions qui pouvaient refuser de démarrer : remplacées sans attendre.
const BLOCKED = ['d0fa4cbf413c', '4eb744499dff', 'ab18f357f4ff'].map((v) => 'referenceboard-' + v);

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const got = await Promise.all(Object.entries(FILES).map(async ([f, hash]) => {
    const r = await fetch(new Request(f, { cache: 'reload' })), b = await r.clone().arrayBuffer();
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
    // Pendant une mise en ligne, le serveur peut mélanger deux versions : on réessaiera plus tard.
    if (!r.ok || !h.startsWith(hash)) throw new Error('Version incomplète : ' + f);
    return [f, r];
  }));
  const c = await caches.open(NAME);
  await Promise.all(got.map(([f, r]) => c.put(f, r)));
  if ((await caches.keys()).some((k) => BLOCKED.includes(k))) await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('referenceboard-') && k !== NAME) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => { if (e.data === 'activer') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(NAME);
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
