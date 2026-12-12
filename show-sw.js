// The tunnel show runs without internet: the first visit caches everything it needs. Pages come from the network
// when it answers within 3 s (so a fix reaches the iMac), else from the cache. The clips, the music, the sound effects
// and the fonts come from the cache. A new build gets a new cache and drops the old one.
const CACHE = 'otp-show-__BUILD__';
const FILES = __FILES__; // the pages, the clips, the music and the sound effects (make_site.py fills it in)

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith('otp-show-') && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (req.mode === 'navigate') return e.respondWith(fresh(req));
  if (url.hostname === 'portal.projection5000.com') return; // the portal's answer must never come from a cache
  if (url.origin !== location.origin || FILES.includes(url.pathname)) e.respondWith(stored(req));
});

async function fresh(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 3000))]);
    if (res.ok && !res.redirected) return res; // not saved: each cache keeps its own build's pages, which match its sound files
    return (await cache.match(req, { ignoreSearch: true })) || res; // an error page from the network: the saved page is better
  } catch {
    const path = new URL(req.url).pathname;
    return (await cache.match(req, { ignoreSearch: true })) || (await cache.match(path.endsWith('/') ? path : path + '/')) || Response.error();
  }
}

async function stored(req) {
  const hit = await caches.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') (await caches.open(CACHE)).put(req, res.clone());
  return res;
}
