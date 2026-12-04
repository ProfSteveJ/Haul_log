/*
  Offline support ("service worker").
  Keeps a copy of the app's files on the phone so it opens at sea.
  It always tries the internet first (so edits to questions.txt show up),
  and falls back to the saved copy if there's no signal within 4 seconds.

  When you update app.js, styles.css or index.html, change the number in
  CACHE below (e.g. v3 -> v4) so phones replace their old saved copy.
  You don't need to do this when you only change questions.txt.
  If you add a new file to the app, add it to the FILES list.
*/
const CACHE = 'haullog-v3';
const FILES = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './questions.txt',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];
const TIMEOUT_MS = 4000;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS); // give up on a weak signal
  try {
    const res = await fetch(req, { signal: controller.signal });
    clearTimeout(timer);
    // Only keep complete, same-site responses
    if (res && res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy));
    }
    return res;
  } catch (e) {
    clearTimeout(timer);
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const page = await caches.match('./index.html');
      if (page) return page;
    }
    return Response.error();
  }
}
