// Service Worker: App offline verfügbar machen; neue Version (VERSION wird beim Deploy gesetzt) wird sofort installiert
// und beim nächsten Öffnen aktiv.
const VERSION = '__BUILD__';
const CACHE = 'tagesplan-' + VERSION;
const ASSETS = [
  './', 'index.html', 'oauth.html', 'css/app.css', 'js/app.js', 'js/core.js', 'js/store.js', 'js/sync.js', 'js/config.js', 'js/oauth.js', 'js/plus.js', 'js/push.js', 'js/theme.js',
  'vendor/supabase.js', 'fonts/inter-latin-wght-normal.woff2', 'fonts/inter-latin-ext-wght-normal.woff2', 'fonts/saira-latin-wght-normal.woff2',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('tagesplan-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase & Co. nie cachen
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' || url.pathname.endsWith('/') });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === 'navigate') { const idx = await cache.match('index.html'); if (idx) return idx; }
      throw err;
    }
  })());
});

// Mitteilungen: Jede muss angezeigt werden, sonst entzieht iOS die Erlaubnis.
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* leer oder unlesbar */ }
  e.waitUntil(self.registration.showNotification(String(m.title || 'Tagesplan'), {
    body: String(m.body || ''), tag: m.tag || undefined, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', lang: 'de',
    data: { date: /^\d{4}-\d{2}-\d{2}$/.test(m.date) ? m.date : null },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const date = e.notification.data?.date, url = new URL(date ? `./?view=now&date=${date}` : './', self.registration.scope).href;
  e.waitUntil((async () => {
    const [win] = await self.clients.matchAll({ type: 'window' });
    if (!win) return self.clients.openWindow(url);
    await win.focus().catch(() => {});
    win.postMessage({ type: 'open', date });
  })());
});
