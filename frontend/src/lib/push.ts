/**
 * Alerts that reach the visitor with the page closed (Web Push). The browser hands out a
 * subscription; the server keeps it next to the flight time and nothing else, and deletes it
 * two hours after the flight.
 */
import { config } from '../config'
import type { Watch } from './watch'

/** Whether this browser and this deployment can deliver alerts with the page closed. */
export function pushAvailable(): boolean {
  return (
    !config.demo &&
    config.vapidPublicKey !== '' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  )
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}

async function post(path: string, body: unknown): Promise<boolean> {
  const response = await fetch(`${config.apiUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.ok
}

/**
 * Ask for permission (call from a click), subscribe, and register the flight with the server.
 * Returns whether alerts are now on; watching in the page works either way.
 */
export async function enablePush(watch: Watch): Promise<boolean> {
  if (!pushAvailable()) return false
  try {
    if ((await Notification.requestPermission()) !== 'granted') return false
    const registration = await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(config.vapidPublicKey),
      }))
    const stored = await post('/watch', {
      subscription: subscription.toJSON(),
      station: watch.station,
      city: watch.city,
      direction: watch.direction,
      when: watch.when,
      seen_p: watch.seenProbability,
    })
    if (stored) {
      // An alert only comes when the risk changes, which can be hours away. This one, shown
      // straight away, proves that notifications reach the screen and shows what to expect.
      await registration.showNotification('Fogcast is watching your flight', {
        body: `${watch.city}: you will get an alert here when the fog risk changes.`,
        tag: 'fogcast-watch',
        icon: '/favicon.svg',
      })
    }
    return stored
  } catch {
    return false
  }
}

/** Stop the server-side watch for this browser. */
export async function disablePush(): Promise<void> {
  if (!pushAvailable()) return
  try {
    const registration = await navigator.serviceWorker.getRegistration('/sw.js')
    const subscription = await registration?.pushManager.getSubscription()
    if (subscription) await post('/unwatch', { endpoint: subscription.endpoint })
  } catch {
    // The watch expires by itself two hours after the flight.
  }
}
