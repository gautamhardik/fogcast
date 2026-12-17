import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { useReducedMotion } from 'motion/react'
import { useEffect } from 'react'
import { setSceneScroll } from '../scene/store'
import type { Route } from './useHashRoute'

/**
 * Inertial scrolling, with scroll progress published to the scene so the camera flies as the
 * page moves. Returns to the top on every route change. Native scrolling is kept under
 * prefers-reduced-motion.
 */
export function useSmoothScroll(route: Route): void {
  const reduced = useReducedMotion() ?? false

  useEffect(() => {
    const publish = () => {
      const limit = document.documentElement.scrollHeight - window.innerHeight
      setSceneScroll(limit > 0 ? window.scrollY / limit : 0)
    }
    if (reduced) {
      window.addEventListener('scroll', publish, { passive: true })
      return () => window.removeEventListener('scroll', publish)
    }
    const lenis = new Lenis({ autoRaf: true, lerp: 0.085, anchors: true })
    lenis.on('scroll', publish)
    return () => lenis.destroy()
  }, [reduced])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    setSceneScroll(0)
  }, [route])
}
