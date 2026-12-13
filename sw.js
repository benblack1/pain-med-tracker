// Soothe Service Worker v15
const CACHE_NAME = 'soothe-v15'
const ASSETS = [
  './',
  './index.html',
  './schedule-logic.js',
  './manifest.json',
  './icon.svg',
  './favicon.svg',
  './favicon.ico',
  './favicon-32.png',
  './favicon-16.png',
  './favicon-48.png',
  './favicon-192.png',
  './icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
  './icon-any-192.png',
  './icon-any-512.png',
  './icon-monochrome-192.png',
  './icon-monochrome-512.png',
  './apple-touch-icon.png',
]

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(ASSETS.map((asset) => cache.add(new Request(asset, { cache: 'reload' })))),
    ),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keyList) =>
      Promise.all(
        keyList.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key)
          }
          return undefined
        }),
      ),
    ),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const url = event.request.url

  if (event.request.method !== 'GET' || url.includes('script.google.com') || url.includes('ntfy.sh')) {
    return
  }

  const pathname = new URL(url).pathname
  const isAppShell =
    event.request.mode === 'navigate' ||
    pathname.endsWith('/') ||
    pathname.endsWith('/index.html') ||
    pathname.endsWith('/schedule-logic.js')

  if (isAppShell) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone()
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache)
            })
          }
          return networkResponse
        })
        .catch(() =>
          caches.match(event.request).then((res) => res || (event.request.mode === 'navigate' ? caches.match('./') : undefined)),
        ),
    )
    return
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone()
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache)
            })
          }
          return networkResponse
        })
        .catch(() => cachedResponse)

      return cachedResponse || fetchPromise
    }),
  )
})
