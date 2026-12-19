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

/**
 * True on an iPhone or iPad when the site is open in the browser rather than from the Home
 * Screen: there, iOS offers web alerts only to a site added to the Home Screen.
 */
export function needsHomeScreen(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  return apple && !standalone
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

export type PushResult =
  | { on: true }
  | { on: false; reason: string }

/** Which step failed, in words a visitor can act on. */
const off = (reason: string): PushResult => ({ on: false, reason })

/**
 * Ask for permission (call from a click), subscribe, and register the flight with the server.
 * Says whether alerts are now on and, if not, which step stopped them; watching in the page
 * works either way.
 */
export async function enablePush(watch: Watch): Promise<PushResult> {
  if (!pushAvailable()) return off('this browser cannot receive alerts with the page closed')
  let permission: NotificationPermission
  try {
    permission = await Notification.requestPermission()
  } catch {
    return off('the browser would not ask for notification permission')
  }
  if (permission === 'denied') return off('notifications are blocked for this site in the browser')
  if (permission !== 'granted') return off('notification permission was not given')
  let registration: ServiceWorkerRegistration
  try {
    registration = await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
  } catch {
    return off('the browser could not start the alert service')
  }
  let subscription: PushSubscription
  try {
    subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(config.vapidPublicKey),
      }))
  } catch {
    return off("the browser's push service refused to subscribe")
  }
  try {
    const stored = await post('/watch', {
      subscription: subscription.toJSON(),
      station: watch.station,
      city: watch.city,
      direction: watch.direction,
      when: watch.when,
      seen_p: watch.seenProbability,
    })
    if (!stored) return off('the server did not accept the flight')
    try {
      // An alert only comes when the risk changes, which can be hours away. This one, shown
      // straight away, proves that notifications reach the screen and shows what to expect.
      await registration.showNotification('Fogcast is watching your flight', {
        body: `${watch.city}: you will get an alert here when the fog risk changes.`,
        tag: 'fogcast-watch',
        icon: '/favicon.svg',
      })
    } catch {
      return off('alerts are on, but the browser would not show a notification')
    }
    return { on: true }
  } catch {
    return off('the server could not be reached')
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
