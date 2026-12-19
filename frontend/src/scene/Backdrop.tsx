import { useFrameBudget } from './useFrameBudget'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { useMediaQuery } from '../hooks/useMediaQuery'

const Scene = lazy(() => import('./Scene'))

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
  } catch {
    return false
  }
}

/**
 * Full-screen backdrop behind the UI. A CSS sky with drifting fog shows immediately and stays
 * as the fallback; the WebGL scene loads as a separate chunk and fades in over it.
 */
export function Backdrop() {
  const [supported] = useState(webglAvailable)
  const [ready, setReady] = useState(false)
  const [lost, setLost] = useState(false)
  const [hidden, setHidden] = useState(false)
  const reducedMotion = useReducedMotion() ?? false
  const small = useMediaQuery('(max-width: 768px), (pointer: coarse)')
  // Measured once the scene is on screen and past the opening; see useFrameBudget.
  const budget = useFrameBudget(ready && !hidden && !reducedMotion)
  const lite = small || budget >= 1

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
      <div className="backdrop-sky absolute inset-0" />
      <div className="backdrop-fog absolute -inset-x-1/4 inset-y-0 animate-drift" />
      <div className="backdrop-fog absolute -inset-x-1/4 inset-y-0 animate-drift-slow opacity-70" />
      {supported && !lost && (
        <div
          className="absolute inset-0 transition-opacity duration-[1600ms] ease-out"
          style={{ opacity: ready ? 1 : 0 }}
        >
          <Suspense fallback={null}>
            <Scene
              lite={lite}
              still={reducedMotion || budget === 2}
              paused={hidden}
              onReady={() => setReady(true)}
              onLost={() => setLost(true)}
            />
          </Suspense>
        </div>
      )}
      {/* Darken the top so the header stays readable over bright fog. */}
      <div className="absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-night-950/75 to-transparent" />
    </div>
  )
}
