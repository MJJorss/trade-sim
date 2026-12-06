// Offline support.
//  - App files: network first, so an online device always gets the newest version; the cached copy is
//    used when offline or when the network is slow.
//  - Game files are cached as they are opened, still encrypted. A reveal file is only ever requested
//    after its game ends, so it is only cached then.
//  - Only this site's own files are handled; the app makes no outside requests.
const VERSION = 'ts-app-2026-12-06b';
const DATA = 'ts-data-v1';                    // kept across app versions
const SLOW_MS = 4000;
const SHELL = [
  'index.html', 'manifest.json', 'css/app.css',
  'js/crypto.js', 'js/data.js', 'js/engine.js', 'js/fmt.js', 'js/game.js', 'js/indicators.js', 'js/keystore.js',
  'js/main.js', 'js/offline.js', 'js/report.js', 'js/rules.js', 'js/sectors.js', 'js/sizing.js', 'js/store.js',
  'js/ui/cards.js', 'js/ui/chart.js', 'js/ui/games.js', 'js/ui/help.js', 'js/ui/journal.js', 'js/ui/report.js',
  'js/ui/settings.js', 'js/ui/tabs.js', 'js/ui/terminal.js', 'js/ui/ticket.js', 'js/ui/unlock.js',
  'vendor/lightweight-charts-5.3.0.mjs',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];
const isData = url => /\.bin$|\/games\/index\.json$/.test(url.pathname);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(p => new Request(p, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== DATA).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(networkFirst(req, isData(url) ? DATA : VERSION, req.mode === 'navigate'));
});

async function networkFirst(req, name, page) {
  const cache = await caches.open(name);
  const net = fetch(req).then(res => {
    if (res.ok) cache.put(page ? 'index.html' : req, res.clone());
    return res;
  });
  net.catch(() => {});                                  // a late failure after the cached copy was used
  const cached = () => cache.match(page ? 'index.html' : req, { ignoreSearch: page });
  const slow = new Promise(r => setTimeout(r, SLOW_MS, 'slow'));
  try {
    const first = await Promise.race([net, slow]);
    if (first !== 'slow') return first;
    return (await cached()) || (await net);          // slow network: use the copy if there is one
  } catch (err) {
    const hit = await cached();
    if (hit) return hit;
    throw err;
  }
}
