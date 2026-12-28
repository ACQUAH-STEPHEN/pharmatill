// Keeps the app itself (and product pictures) on the device so it opens without internet.
// Database requests are never cached here.
const CACHE = 'pharmatill-v2';
const CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.json', 'icon-192.png', CDN];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).then(() => c.add('login.jpg').catch(() => {}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const keep = (req, res) => {
  if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
  return res;
};
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.pathname.includes('/storage/v1/object/public/product-images/') || req.url.startsWith(CDN))
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => keep(req, res))));
  else if (url.origin === location.origin) // newest version when online, saved copy when not
    e.respondWith(fetch(req).then(res => keep(req, res)).catch(() => caches.match(req, {ignoreSearch: true})));
});
