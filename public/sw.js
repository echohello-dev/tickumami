// Keeps the app shell available offline. Task data lives in localStorage, not here.
const CACHE = 'tk-shell-v3'

async function installShell() {
  const html = await fetch('/', { cache: 'reload' })
  if (!html.ok) throw new Error('Could not load the app shell')
  const markup = await html.clone().text()
  const assets = [...markup.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g)].map((match) => match[1])
  const cache = await caches.open(CACHE)
  await cache.addAll(assets)
  await cache.put('/', html)
  await self.skipWaiting()
}

self.addEventListener('install', (event) => event.waitUntil(installShell()))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/')) return
  const key = e.request.mode === 'navigate' ? '/' : e.request
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(key, copy))
        }
        return res
      })
      .catch(() => caches.match(key)),
  )
})

self.addEventListener('push', (e) => {
  e.waitUntil(
    fetch('/api/reminders/due')
      .then((res) => res.json())
      .then(({ reminders }) => reminders)
      .catch(() => [])
      // A push must always show something.
      .then((list) => Promise.all((list.length ? list : [{ id: 'tk', title: 'You have a reminder' }]).map((r) => self.registration.showNotification(r.title, { body: r.time ? `Due ${r.time}` : '', tag: r.id, requireInteraction: !!r.urgent, icon: '/icon-180.png' })))),
  )
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.openWindow('/#/today'))
})
