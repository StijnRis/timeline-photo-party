// Service worker: lets the app open without a connection once it has been loaded, and always
// prefers the newest deploy when online (replaces the old "reload if outdated" check).
//
// Not bundled: vite.config.ts emits this file as /sw.js and fills in the placeholders below.
// Players still need the internet (or a shared Wi-Fi) for the signalling server and for map tiles.

const BUILD = '__BUILD_ID__'
const PRECACHE = /** @type {string[]} */ (__PRECACHE__)
const APP_CACHE = `snapster-app-${BUILD}`
const MODEL_CACHE = 'snapster-models' // 7 MB of face models, kept across deploys
const KEEP_BUILDS = 2 // an open tab of the previous build may still fetch its lazy chunks

const scope = self.registration.scope
const url = (p) => new URL(p, scope).href

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE)
      // a failing optional file must not block the update
      await Promise.all(['./', ...PRECACHE].map((p) => cache.add(new Request(url(p), { cache: 'reload' })).catch(() => {})))
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const apps = (await caches.keys()).filter((k) => k.startsWith('snapster-app-')).sort()
      await Promise.all(apps.slice(0, Math.max(0, apps.length - KEEP_BUILDS)).map((k) => caches.delete(k)))
      await self.clients.claim()
    })(),
  )
})

/** Newest from the network, the cached copy when offline. */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  try {
    const res = await fetch(request, { cache: 'no-cache' })
    if (res.ok) cache.put(request, res.clone())
    return res
  } catch (err) {
    const hit = (await cache.match(request, { ignoreSearch: true })) ?? (await caches.match(url('./')))
    if (hit) return hit
    throw err
  }
}

/** Hashed or rarely changing files: the cache wins, the network fills it. */
async function cacheFirst(request, cacheName) {
  const hit = await caches.match(request)
  if (hit) return hit
  const res = await fetch(request)
  if (res.ok) (await caches.open(cacheName)).put(request, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const u = new URL(request.url)
  if (u.origin !== location.origin) return // map tiles, signalling and relays are not ours to cache
  if (!u.href.startsWith(scope)) return
  const path = u.href.slice(scope.length)
  if (request.mode === 'navigate' || path === '' || path === 'index.html' || path === 'version.json' || path === 'manifest.webmanifest') {
    return event.respondWith(networkFirst(request, APP_CACHE))
  }
  if (path.startsWith('models/')) return event.respondWith(cacheFirst(request, MODEL_CACHE))
  if (path.startsWith('assets/')) return event.respondWith(cacheFirst(request, APP_CACHE))
})
