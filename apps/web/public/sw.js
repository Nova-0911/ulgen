// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ulgen's service worker: the app shell only, so the installed app opens at once and
// even offline. It NEVER touches market data or our API: requests to other origins
// (Binance) and to /api pass straight through, untouched.
//
// - Pages: from the network (with navigation preload, so the worker costs no time),
//   the cached shell only when the network fails.
// - /assets/: content-hashed, so cache first. When a new shell arrives (a deploy),
//   the old assets are dropped.
// - Everything else, Binance REST from the Data Worker included, is routed straight to
//   the network by the browser's static router (Chrome/Edge 123+), so a stopped worker
//   is never woken up for it. Browsers without the router skip our handler instead.

const SHELL = 'ulgen-shell-v1';
const ASSETS = 'ulgen-assets-v1';
const scope = new URL(self.registration.scope);
const shellUrl = scope.href;
const assetsPath = `${scope.pathname}assets/`;

/** Static routes: the fetch handler sees only pages and, while running, our assets. */
async function addRoutes(event) {
  if (typeof event.addRoutes !== 'function' || typeof URLPattern !== 'function') return;
  const assets = new URLPattern({ protocol: scope.protocol.slice(0, -1), hostname: scope.hostname, port: scope.port, pathname: `${assetsPath}*` });
  try {
    await event.addRoutes([
      { condition: { requestMode: 'navigate' }, source: 'fetch-event' },
      { condition: { urlPattern: assets, runningStatus: 'running' }, source: 'fetch-event' },
      { condition: { urlPattern: new URLPattern({}) }, source: 'network' },
    ]);
  } catch {
    // An older router that rejects a rule: the fetch handler still filters.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(addRoutes(event));
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.add(new Request(shellUrl, { cache: 'reload' })))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, ASSETS]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

async function page(event) {
  try {
    const res = (await event.preloadResponse) || (await fetch(event.request));
    if (res.ok && new URL(event.request.url).pathname === scope.pathname) event.waitUntil(saveShell(res.clone()));
    return res;
  } catch (err) {
    const cached = await caches.match(shellUrl, { cacheName: SHELL });
    if (cached) return cached;
    throw err;
  }
}

async function saveShell(res) {
  const cache = await caches.open(SHELL);
  const old = await cache.match(shellUrl);
  const text = await res.clone().text();
  if (old && (await old.text()) !== text) await caches.delete(ASSETS);
  await cache.put(shellUrl, res);
}

async function asset(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') await cache.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') event.respondWith(page(event));
  else if (url.pathname.startsWith(assetsPath)) event.respondWith(asset(req));
});
