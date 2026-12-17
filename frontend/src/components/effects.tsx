/** Page-level effects: the veil that passes between screens, and the cursor ring. */
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { useEffect, useState } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { Route } from '../hooks/useHashRoute'

const ROUTE_LABEL: Record<Route, { index: string; lead: string; word: string }> = {
  forecast: { index: '01', lead: 'The', word: 'forecast' },
  trip: { index: '02', lead: 'Trip', word: 'check' },
  assistant: { index: '03', lead: 'The', word: 'assistant' },
  replay: { index: '04', lead: 'The', word: 'replay' },
}

/** A sheet with two curved edges, in a 100 x 100 box: top edge at `t`, bottom edge at `b`,
 * each bowed towards its control height. */
const sheet = (t: number, tc: number, b: number, bc: number): string =>
  `M0,${t} Q50,${tc} 100,${t} L100,${b} Q50,${bc} 0,${b} Z`

// Rises from the bottom with a swelling leading edge, settles flat, then leaves through the
// top with its trailing edge lagging in the middle.
const SHEET = [
  sheet(100, 100, 100, 100),
  sheet(48, -14, 100, 100),
  sheet(0, 0, 100, 100),
  sheet(0, 0, 100, 100),
  sheet(0, 0, 52, 114),
  sheet(0, 0, 0, 0),
]
const TIMES = [0, 0.24, 0.42, 0.58, 0.78, 1]
const DURATION = 1.7
const EASE = [0.65, 0, 0.35, 1] as const

/**
 * The transition between screens: a dark sheet rises with a curved edge, holds for a beat
 * with the name of the destination, and lifts away. Nothing flashes.
 */
export function Veil({ route }: { route: Route }) {
  const reduced = useReducedMotion() ?? false
  const [first] = useState(route)
  const [seen, setSeen] = useState(false)
  if (route !== first && !seen) setSeen(true)
  if (reduced || !seen) return null
  const label = ROUTE_LABEL[route]
  return (
    <div key={route} aria-hidden="true" className="pointer-events-none fixed inset-0 z-50">
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        {/* A lighter sheet leads; the dark one follows a moment behind, which gives depth. */}
        <motion.path
          fill="#1a2027"
          initial={{ d: SHEET[0] }}
          animate={{ d: SHEET }}
          transition={{ duration: DURATION, times: TIMES, ease: EASE }}
        />
        <motion.path
          fill="#0a0d10"
          initial={{ d: SHEET[0] }}
          animate={{ d: SHEET }}
          transition={{ duration: DURATION, times: TIMES, ease: EASE, delay: 0.09 }}
        />
      </svg>
      <motion.div
        className="absolute inset-0 grid place-items-center"
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: [0, 1, 1, 0], y: [30, 0, 0, -40] }}
        transition={{ duration: DURATION, times: [0.26, 0.44, 0.6, 0.74], ease: 'easeOut' }}
      >
        <div className="text-center">
          <div className="text-xs tracking-[0.3em] text-mist-400">{label.index} — 04</div>
          <div className="display mt-3 text-[15vw] text-mist-50 sm:text-[8.5rem]">
            {label.lead} <em>{label.word}</em>
          </div>
        </div>
      </motion.div>
    </div>
  )
}

const INTERACTIVE = 'a, button, input, select, textarea, label, [role="group"][tabindex]'

/** A fine ring that trails the pointer and opens up over anything clickable. Mouse only. */
export function CursorRing() {
  const fine = useMediaQuery('(hover: hover) and (pointer: fine)')
  const reduced = useReducedMotion() ?? false
  const x = useMotionValue(-100)
  const y = useMotionValue(-100)
  const springX = useSpring(x, { stiffness: 220, damping: 26, mass: 0.7 })
  const springY = useSpring(y, { stiffness: 220, damping: 26, mass: 0.7 })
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
      className="pointer-events-none fixed left-0 top-0 z-[60] -ml-4 -mt-4 h-8 w-8 rounded-full border border-mist-50/70 mix-blend-difference"
      style={{ x: springX, y: springY }}
      animate={{ scale: active ? 1.9 : 1, opacity: active ? 1 : 0.7 }}
      transition={{ type: 'spring', stiffness: 220, damping: 22 }}
    />
  )
}
