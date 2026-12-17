import { useSyncExternalStore } from 'react'
import type { SceneView } from '../scene/store'

export type Route = SceneView

const ROUTES: Record<string, Route> = {
  '': 'forecast',
  forecast: 'forecast',
  trip: 'trip',
  assistant: 'assistant',
  replay: 'replay',
}

export function routeFromHash(hash: string): Route {
  return ROUTES[hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? ''] ?? 'forecast'
}

export const routeHref = (route: Route): string => (route === 'forecast' ? '#/' : `#/${route}`)

/** Hash routing keeps the site a plain static bundle: no server rewrite rules are needed. */
export function useHashRoute(): Route {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener('hashchange', notify)
      return () => window.removeEventListener('hashchange', notify)
    },
    () => routeFromHash(window.location.hash),
    () => 'forecast' as Route,
  )
}
