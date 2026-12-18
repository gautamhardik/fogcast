import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Letters } from './kinetic'

/** How long the opening holds before the curtain lifts, in milliseconds. */
const HOLD_MS = 3000
const SLATS = [0, 1, 2, 3, 4, 5]
const EASE = [0.76, 0, 0.24, 1] as const

interface Lamp {
  x: number
  y: number
  r: number
  color: string
  /** Seconds after the start at which it comes on. */
  at: number
}

/**
 * Approach and runway edge lights seen from the final approach, running off to a horizon in
 * the fog. They come on from the threshold outwards, each one fading up slowly: nothing in
 * the opening flashes.
 */
function runwayLamps(): Lamp[] {
  const lamps: Lamp[] = []
  const rows = 16
  for (let i = 0; i < rows; i++) {
    // 0 at the horizon, 1 nearest the viewer; spacing grows towards the viewer.
    const t = i / (rows - 1)
    const depth = Math.pow(t, 1.9)
    const y = 18 + depth * 132
    const half = 6 + depth * 168
    const r = 0.6 + depth * 2.6
    const at = 0.55 + (1 - t) * 0.04 + t * 0.95
    lamps.push({ x: 200 - half, y, r, color: '#f6ead2', at })
    lamps.push({ x: 200 + half, y, r, color: '#f6ead2', at })
    if (i % 2 === 0) lamps.push({ x: 200, y: y + 1, r: r * 0.8, color: '#dfe6ff', at: at + 0.05 })
  }
  // Red bars either side of the threshold, the nearest lights of all.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      lamps.push({ x: 200 + side * (182 + k * 8), y: 146 - k * 2, r: 2.4, color: '#ff6a55', at: 1.55 })
    }
  }
  // A green threshold row at the far end.
  for (let k = -3; k <= 3; k++) lamps.push({ x: 200 + k * 2.4, y: 17, r: 0.6, color: '#7fe3a8', at: 0.5 })
  return lamps
}

const LAMPS = runwayLamps()

/**
 * The opening: a night approach into fog. Approach lights come on along the runway, the
 * wordmark swings up letter by letter, a readout counts the
 * visibility down as the fog thickens, and the slat curtain lifts to show the airfield.
 * Skipped under reduced motion.
 */
export function Intro() {
  const reduced = useReducedMotion() ?? false
  const [show, setShow] = useState(!reduced)
  const [visibility, setVisibility] = useState(5000)

  useEffect(() => {
    if (!show) return
    const id = setTimeout(() => setShow(false), HOLD_MS)
    // The visibility readout falls from 5 km to the dense-fog line, easing out.
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 2200)
      const eased = 1 - Math.pow(1 - t, 3)
      setVisibility(Math.round(5000 - (5000 - 550) * eased))
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      clearTimeout(id)
      cancelAnimationFrame(frame)
    }
  }, [show])

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="intro"
          aria-hidden="true"
          className="fixed inset-0 z-[70] flex"
          // The parent waits for the slowest slat before it is removed.
          exit={{ opacity: 1 }}
          transition={{ duration: 1.3 }}
        >
          {SLATS.map((slat) => (
            <motion.div
              key={slat}
              className="h-full flex-1 border-x border-mist-50/[0.06] bg-night-950"
              exit={{ y: '-101%' }}
              transition={{ duration: 0.95, ease: EASE, delay: 0.12 + slat * 0.05 }}
            />
          ))}

          <motion.div
            className="absolute inset-0 overflow-hidden"
            exit={{ opacity: 0, y: -70 }}
            transition={{ duration: 0.55, ease: [0.55, 0, 1, 0.45] }}
          >
            {/* Blue-hour sky with dawn at the far end of the runway. */}
            <motion.div
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(55% 24% at 50% 62%, rgb(255 168 112 / 0.22), transparent 70%), radial-gradient(110% 60% at 50% 64%, rgb(92 82 160 / 0.32), transparent 72%), linear-gradient(180deg, #03050f 0%, #070b22 45%, #121a42 66%, #0a0e26 100%)',
              }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 1.4, ease: 'easeOut' }}
            />

            {/* The runway, from the horizon to the bottom of the screen. */}
            <svg
              className="absolute inset-x-0 bottom-0 h-[38%] w-full"
              viewBox="0 0 400 150"
              // Keep the horizon: wide screens crop the nearest lights, narrow ones the sides.
              preserveAspectRatio="xMidYMin slice"
            >
              <defs>
                <filter id="intro-glow" x="-200%" y="-200%" width="500%" height="500%">
                  <feGaussianBlur stdDeviation="1.6" />
                </filter>
                <linearGradient id="intro-strip" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#1b2350" stopOpacity="0" />
                  <stop offset="1" stopColor="#1b2350" stopOpacity="0.55" />
                </linearGradient>
              </defs>
              <motion.path
                d="M194,17 L206,17 L374,150 L26,150 Z"
                fill="url(#intro-strip)"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 1.6, delay: 0.3 }}
              />
              {LAMPS.map((lamp, i) => (
                <motion.g
                  key={i}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.9, delay: lamp.at, ease: 'easeOut' }}
                >
                  <circle cx={lamp.x} cy={lamp.y} r={lamp.r * 2.6} fill={lamp.color} opacity="0.22" filter="url(#intro-glow)" />
                  <circle cx={lamp.x} cy={lamp.y} r={lamp.r * 0.75} fill={lamp.color} opacity="0.85" />
                </motion.g>
              ))}
            </svg>

            {/* Fog banks drifting across the horizon, thickening as the readout falls. */}
            <motion.div
              className="absolute inset-x-[-25%] top-[50%] h-[36%]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.9 }}
              transition={{ duration: 2.4, delay: 0.4, ease: 'easeOut' }}
            >
              <div className="backdrop-fog absolute inset-0 animate-drift" />
              <div className="backdrop-fog absolute inset-0 animate-drift-slow opacity-70" />
            </motion.div>

            <div className="absolute inset-x-0 top-[13%] flex flex-col items-center px-6 text-center">
              <motion.p
                className="eyebrow flex items-center gap-3"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.9, delay: 0.2 }}
              >
                <span className="h-px w-8 bg-mist-50/30" />
                8 airports<span className="hidden sm:inline"> · Amritsar to Guwahati</span>
                <span className="h-px w-8 bg-mist-50/30" />
              </motion.p>

              <div className="relative mt-5">
                <div className="display relative flex justify-center text-[5.2rem] text-mist-50 sm:text-[10.5rem]">
                  <Letters text="Fog" delay={0.35} />
                  <Letters text="cast" delay={0.55} className="italic" />
                </div>
              </div>

              <motion.p
                className="mt-3 max-w-md text-base text-mist-200 sm:text-lg"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 1, delay: 1.1 }}
              >
                Dense fog at north India's airports, forecast <em className="display text-[1.15em] italic">48 hours</em> ahead
              </motion.p>

              <motion.div
                className="mt-7 flex items-center gap-4"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.8, delay: 1.3 }}
              >
                <span className="eyebrow">Visibility</span>
                <span
                  className="figure w-[4.6ch] text-right text-4xl !font-light transition-colors duration-700"
                  style={{ color: visibility <= 600 ? 'var(--color-risk-high)' : 'var(--color-mist-50)' }}
                >
                  {visibility.toLocaleString('en-IN')}
                </span>
                <span className="eyebrow">m</span>
              </motion.div>
              <div className="mt-4 h-px w-48 overflow-hidden bg-mist-50/12">
                <motion.div
                  className="h-full bg-runway"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  style={{ transformOrigin: 'left' }}
                  transition={{ duration: 2.4, delay: 0.3, ease: [0.45, 0, 0.2, 1] }}
                />
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
