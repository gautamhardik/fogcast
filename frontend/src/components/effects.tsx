/** Page-level effects: the curtain between screens, the cursor ring and the HUD overlay. */
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { Route } from '../hooks/useHashRoute'
import { fmtIstClock } from '../lib/time'
import { sceneTargets } from '../scene/store'

const ROUTE_LABEL: Record<Route, { index: string; name: string }> = {
  forecast: { index: '01', name: 'Forecast' },
  trip: { index: '02', name: 'Trip check' },
  assistant: { index: '03', name: 'Assistant' },
  replay: { index: '04', name: 'Replay' },
}
const SLATS = [0, 1, 2, 3, 4, 5]

/**
 * The transition between screens: black slats rise in sequence to cover the page, the name
 * of the destination flashes up, and the slats carry on upwards to reveal it.
 */
export function Curtain({ route }: { route: Route }) {
  const reduced = useReducedMotion() ?? false
  const [first] = useState(route)
  const [seen, setSeen] = useState(false)
  if (route !== first && !seen) setSeen(true)
  if (reduced || !seen) return null
  const label = ROUTE_LABEL[route]
  return (
    <div key={route} aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 flex">
      {SLATS.map((slat) => (
        <motion.div
          key={slat}
          className="h-full flex-1 border-x border-runway/25 bg-night-950"
          initial={{ y: '101%' }}
          animate={{ y: ['101%', '0%', '0%', '-101%'] }}
          transition={{
            duration: 1.35,
            times: [0, 0.36, 0.62, 1],
            ease: [0.76, 0, 0.24, 1],
            delay: slat * 0.05,
          }}
        />
      ))}
      <motion.div
        className="absolute inset-0 grid place-items-center"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: [0, 1, 1, 0], scale: [0.9, 1, 1, 1.15] }}
        transition={{ duration: 1.35, times: [0.22, 0.4, 0.66, 0.8] }}
      >
        <div className="text-center">
          <div className="mono text-sm tracking-[0.4em] text-mist-300">{label.index} / 04</div>
          <div className="display text-[17vw] text-runway sm:text-[11rem]">{label.name}</div>
        </div>
      </motion.div>
    </div>
  )
}

const INTERACTIVE = 'a, button, input, select, textarea, label, [role="group"][tabindex]'

/** A ring that trails the pointer and swells over anything clickable. Mouse only. */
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
      className="pointer-events-none fixed left-0 top-0 z-[60] -ml-6 -mt-6 grid h-12 w-12 place-items-center"
      style={{ x: springX, y: springY }}
    >
      {/* A flight-path marker: a ring with wings. */}
      <motion.span
        className="absolute h-full w-full rounded-[50%] border-2 border-runway"
        animate={{ scale: active ? 1.5 : 0.55, rotate: active ? 90 : 0 }}
        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
      />
      <motion.span className="absolute h-0.5 bg-runway" animate={{ width: active ? 0 : 56 }} />
      <span className="absolute h-1 w-1 bg-mist-50" />
    </motion.div>
  )
}

/**
 * Head-up display around the edge of wide screens. Altitude and distance follow the scroll
 * position, as on an approach; they are part of the scene, not forecast data.
 */
export function Hud() {
  const wide = useMediaQuery('(min-width: 1180px)')
  const reduced = useReducedMotion() ?? false
  const altitude = useRef<HTMLSpanElement>(null)
  const distance = useRef<HTMLSpanElement>(null)
  const tape = useRef<HTMLDivElement>(null)
  const clock = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!wide) return
    let frame = 0
    let shown = -1
    const tick = () => {
      const s = reduced ? 0 : sceneTargets.scroll
      if (Math.abs(s - shown) > 0.0005) {
        shown = s
        if (altitude.current) altitude.current.textContent = String(Math.round(1500 - 1450 * s)).padStart(4, '0')
        if (distance.current) distance.current.textContent = (4.6 * (1 - s)).toFixed(1)
        if (tape.current) tape.current.style.backgroundPositionY = `${s * 600}px`
      }
      if (clock.current) {
        const now = new Date()
        clock.current.textContent = `${fmtIstClock(now)}:${String(now.getUTCSeconds()).padStart(2, '0')}`
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [wide, reduced])

  if (!wide) return null
  const corner = 'absolute h-6 w-6 border-runway/80'
  return (
    <div aria-hidden="true" className="mono pointer-events-none fixed inset-0 z-20 text-[10px] tracking-[0.2em] text-mist-200">
      <span className={`${corner} left-4 top-4 border-l-2 border-t-2`} />
      <span className={`${corner} right-4 top-4 border-r-2 border-t-2`} />
      <span className={`${corner} bottom-4 left-4 border-b-2 border-l-2`} />
      <span className={`${corner} bottom-4 right-4 border-b-2 border-r-2`} />

      <div className="absolute left-5 top-1/2 flex -translate-y-1/2 items-center gap-2">
        <div
          ref={tape}
          className="h-64 w-3 opacity-70"
          style={{ backgroundImage: 'repeating-linear-gradient(180deg, rgb(246 240 228 / 0.8) 0 1px, transparent 1px 12px)' }}
        />
        <div className="border border-runway/70 bg-night-950/70 px-2 py-1 text-runway">
          ALT <span ref={altitude} className="text-sm font-bold text-mist-50">1500</span> FT
        </div>
      </div>

      <div className="absolute right-5 top-1/2 -translate-y-1/2 text-right">
        <div className="border border-runway/70 bg-night-950/70 px-2 py-1 text-runway">
          DIST <span ref={distance} className="text-sm font-bold text-mist-50">4.6</span> NM
        </div>
        <div className="mt-2 text-mist-300">GS −3.0°</div>
        <div className="mt-1 text-mist-300">RWY 28 · VIDP</div>
      </div>

      <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 text-mist-300">
        <span className="h-px w-16 bg-mist-300/50" />
        <span>
          IST <span ref={clock} className="text-mist-50" />
        </span>
        <span className="h-px w-16 bg-mist-300/50" />
      </div>
    </div>
  )
}
