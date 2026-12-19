import { useEffect, useState } from 'react'
import type { SceneView } from '../scene/store'

/** The page is one continuous scroll; a "route" is the section currently in view. */
export type Route = SceneView

export const ROUTES: Route[] = ['forecast', 'trip', 'assistant', 'replay']

export function routeFromHash(hash: string): Route {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? ''
  return (ROUTES as string[]).includes(name) ? (name as Route) : 'forecast'
}

export const routeHref = (route: Route): string => `#${route}`

/** The section nearest the top of the viewport, for highlighting the navigation. */
export function useActiveSection(): Route {
  const [active, setActive] = useState<Route>('forecast')
  useEffect(() => {
    const measure = () => {
      const line = window.innerHeight * 0.4
      let current: Route = 'forecast'
      for (const id of ROUTES) {
        const top = document.getElementById(id)?.getBoundingClientRect().top
        if (top !== undefined && top <= line) current = id
      }
      setActive(current)
    }
    measure()
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [])
  return active
}
