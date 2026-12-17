/** Page-level effects: the fog wipe between screens and the cursor ring. */
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { useEffect, useState } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { Route } from '../hooks/useHashRoute'

/** A bank of fog that sweeps across the screen while one screen replaces another. */
export function FogWipe({ route }: { route: Route }) {
  const reduced = useReducedMotion() ?? false
  const [first] = useState(route)
  const [seen, setSeen] = useState(false)
  if (route !== first && !seen) setSeen(true)
  if (reduced || !seen) return null
  return (
    <motion.div
      key={route}
      aria-hidden="true"
      className="fog-wipe pointer-events-none fixed inset-y-0 -left-full z-40 w-[200vw]"
      initial={{ x: '-10%', opacity: 0 }}
      animate={{ x: ['-10%', '45%', '110%'], opacity: [0, 1, 0] }}
      transition={{ duration: 1.25, ease: [0.4, 0, 0.2, 1], times: [0, 0.45, 1] }}
    />
  )
}

const INTERACTIVE = 'a, button, input, select, textarea, label, [role="group"][tabindex]'

/** A soft ring that trails the pointer and swells over anything clickable. Mouse only. */
export function CursorGlow() {
  const fine = useMediaQuery('(hover: hover) and (pointer: fine)')
  const reduced = useReducedMotion() ?? false
  const x = useMotionValue(-100)
  const y = useMotionValue(-100)
  const springX = useSpring(x, { stiffness: 320, damping: 30, mass: 0.6 })
  const springY = useSpring(y, { stiffness: 320, damping: 30, mass: 0.6 })
  const [active, setActive] = useState(false)

  useEffect(() => {
    if (!fine || reduced) return
    const onMove = (event: PointerEvent) => {
      x.set(event.clientX)
      y.set(event.clientY)
      const target = event.target
      setActive(target instanceof Element && target.closest(INTERACTIVE) !== null)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [fine, reduced, x, y])

  if (!fine || reduced) return null
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[60] -ml-5 -mt-5 h-10 w-10 rounded-full border border-white/50 mix-blend-difference"
      style={{ x: springX, y: springY }}
      animate={{ scale: active ? 1.9 : 1, backgroundColor: active ? 'rgb(255 255 255 / 0.22)' : 'rgb(255 255 255 / 0)' }}
      transition={{ type: 'spring', stiffness: 300, damping: 22 }}
    />
  )
}
