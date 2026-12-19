/* Fogcast service worker: shows flight-watch alerts sent by the server. It caches nothing. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    message = {}
  }
  const title = typeof message.title === 'string' ? message.title : 'Fog risk for your flight changed'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === 'string' ? message.body : '',
      tag: 'fogcast-watch',
      renotify: true,
      icon: '/favicon.svg',
      data: { url: typeof message.url === 'string' ? message.url : '/#trip' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // Only ever open this site, whatever the message said.
  const wanted = new URL(event.notification.data?.url ?? '/#trip', self.location.origin)
  const target = wanted.origin === self.location.origin ? wanted.href : `${self.location.origin}/#trip`
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
      return open ? open.focus().then((w) => w.navigate(target)) : self.clients.openWindow(target)
    }),
  )
})
