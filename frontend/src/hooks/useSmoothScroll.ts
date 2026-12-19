import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { useReducedMotion } from 'motion/react'
import { useEffect } from 'react'
import { setSceneScroll } from '../scene/store'
import { routeFromHash } from './useHashRoute'

/**
 * Inertial scrolling for the whole page, with scroll progress published to the scene so the
 * camera flies down the approach as the page moves. In-page links glide to their section. Native scrolling
 * is kept under prefers-reduced-motion.
 */
export function useSmoothScroll(): void {
  const reduced = useReducedMotion() ?? false

  useEffect(() => {
    // A reload opens on the answer at the top, not wherever the last visit stopped; a link to
    // a section (#trip, or the older #/trip) opens on that section.
    window.history.scrollRestoration = 'manual'
    const target = window.location.hash ? routeFromHash(window.location.hash) : 'forecast'
    if (target === 'forecast') {
      window.scrollTo(0, 0)
      return
    }
    // The sections above it fill in as their data and code arrive, moving it down the page,
    // so settle on it again once they have.
    const go = () => document.getElementById(target)?.scrollIntoView({ block: 'start' })
    const timers = [200, 1200, 3600].map((ms) => window.setTimeout(go, ms))
    return () => timers.forEach((id) => window.clearTimeout(id))
  }, [])

  useEffect(() => {
    const publish = () => {
      const limit = document.documentElement.scrollHeight - window.innerHeight
      setSceneScroll(limit > 0 ? window.scrollY / limit : 0)
    }
    if (reduced) {
      window.addEventListener('scroll', publish, { passive: true })
      return () => window.removeEventListener('scroll', publish)
    }
    const lenis = new Lenis({ autoRaf: true, lerp: 0.09, anchors: { offset: -88 } })
    lenis.on('scroll', publish)
    return () => lenis.destroy()
  }, [reduced])
}
