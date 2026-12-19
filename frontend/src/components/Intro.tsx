import { tr } from '../lib/i18n'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Letters } from './kinetic'

/** How long the opening holds before the curtain lifts, in milliseconds. */
const HOLD_MS = 3400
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

interface Mark {
  points: string
  opacity: number
}

// The picture is drawn in true perspective. Distance along the ground is z, with z = 1 at
// the bottom edge; a point at distance z sits 1/z of the way from the horizon to the bottom.
const HORIZON_Y = 17
const depthOf = (z: number) => 1 / z
const yAt = (z: number) => HORIZON_Y + depthOf(z) * 133
/** x for a sideways position u, in runway half-widths, at distance z. */
const xAt = (u: number, z: number) => 200 + u * (2 + depthOf(z) * 172)
const THRESHOLD = 2.2
const FAR_END = 26

function quad(u1: number, u2: number, zNear: number, zFar: number): string {
  const corner = (u: number, z: number) => `${xAt(u, z).toFixed(2)},${yAt(z).toFixed(2)}`
  return [corner(u1, zNear), corner(u2, zNear), corner(u2, zFar), corner(u1, zFar)].join(' ')
}

/**
 * A runway seen from the final approach: approach lights leading in, a green threshold bar,
 * painted keys, touchdown and aiming marks, a dashed centre line, edge lights running off to
 * a red bar at the far end. The lights come on from the nearest outwards, each fading up
 * slowly: nothing in the opening flashes.
 */
function runway(): { lamps: Lamp[]; marks: Mark[] } {
  const lamps: Lamp[] = []
  const marks: Mark[] = []
  const WHITE = '#fff4dc'
  const COOL = '#e6ecff'
  const lamp = (u: number, z: number, color: string, scale = 1) => {
    const d = depthOf(z)
    lamps.push({ x: xAt(u, z), y: yAt(z), r: (0.34 + d * 2.5) * scale, color, at: 0.4 + (1 - d) * 1.25 })
  }
  // Paint fades with distance, as it does through mist.
  const mark = (u1: number, u2: number, zNear: number, zFar: number, strength = 1) =>
    marks.push({ points: quad(u1, u2, zNear, zFar), opacity: Math.min(0.62, 0.12 + 1.5 * depthOf(zNear)) * strength })

  // Approach lights: bars of five on the centre line, one wide crossbar, red side rows.
  for (let z = 1.05; z < THRESHOLD - 0.12; z += 0.17) {
    for (const u of [-0.14, -0.07, 0, 0.07, 0.14]) lamp(u, z, WHITE, 0.8)
    if (z > 1.72) for (const side of [-1, 1]) for (const k of [0, 1, 2]) lamp(side * (0.42 + k * 0.07), z, '#ff6a55', 0.8)
  }
  for (let k = -5; k <= 5; k++) if (Math.abs(k) > 1) lamp(k * 0.17, 1.56, WHITE, 0.85)
  // Threshold: a green bar across, then the painted keys.
  for (let k = -8; k <= 8; k++) lamp(k * 0.125, THRESHOLD, '#6fe8a6', 0.75)
  for (let k = 0; k < 6; k++) {
    for (const side of [-1, 1]) mark(side * (0.1 + k * 0.145), side * (0.19 + k * 0.145), THRESHOLD + 0.08, THRESHOLD + 0.5)
  }
  // Touchdown bars, then the two aiming blocks.
  for (const z of [3.1, 3.9]) for (const side of [-1, 1]) for (const k of [0, 1, 2]) mark(side * (0.3 + k * 0.11), side * (0.37 + k * 0.11), z, z + 0.42)
  for (const side of [-1, 1]) mark(side * 0.28, side * 0.56, 4.9, 5.8)
  for (const z of [6.9, 8.3]) for (const side of [-1, 1]) for (const k of [0, 1]) mark(side * (0.3 + k * 0.11), side * (0.37 + k * 0.11), z, z + 0.5)
  // Centre line dashes and side stripes.
  for (let z = 2.9; z < FAR_END; z += 1.1) mark(-0.028, 0.028, z, z + 0.55)
  for (const side of [-1, 1]) mark(side * 0.93, side * 0.955, THRESHOLD + 0.08, FAR_END, 0.7)
  // Edge lights and, between them, the centre-line lights.
  for (let z = THRESHOLD + 0.35; z < FAR_END; z += 0.62) {
    lamp(-1.06, z, WHITE)
    lamp(1.06, z, WHITE)
  }
  for (let z = 2.9; z < FAR_END; z += 1.1) lamp(0, z + 0.82, COOL, 0.55)
  // Red bar at the far end.
  for (let k = -3; k <= 3; k++) lamp(k * 0.3, FAR_END, '#ff6a55', 1.3)
  return { lamps, marks }
}

/** The logo's three fog bars, as in the header. */
const BARS = [
  { d: 'M1 1.5h98', warm: true, opacity: 1 },
  { d: 'M18 6h74', warm: false, opacity: 0.55 },
  { d: 'M38 10.5h42', warm: false, opacity: 0.28 },
]

const RUNWAY = runway()
const SURFACE = quad(-1, 1, THRESHOLD, FAR_END)

const SEEN_KEY = 'fogcast.intro'

function seenThisSession(): boolean {
  try {
    return window.sessionStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return false
  }
}

function markSeen(): void {
  try {
    window.sessionStorage.setItem(SEEN_KEY, '1')
  } catch {
    // Storage can be refused; the opening then plays on each load.
  }
}

/**
 * The opening: a night approach into fog. Approach lights come on along the runway, the
 * wordmark swings up letter by letter, a readout counts the
 * visibility down as the fog thickens, and the slat curtain lifts to show the airfield.
 * Skipped under reduced motion.
 */
export function Intro() {
  const reduced = useReducedMotion() ?? false
  // Once per browser session: a reload or a second look goes straight to the forecast.
  const [show, setShow] = useState(() => !reduced && !seenThisSession())
  const [visibility, setVisibility] = useState(5000)

  useEffect(() => {
    if (!show) return
    const id = setTimeout(() => setShow(false), HOLD_MS)
    markSeen()
    // Any click or key press skips it.
    const skip = () => setShow(false)
    window.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', skip)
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
      window.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', skip)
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
              className="absolute inset-x-0 bottom-0 h-[44%] w-full"
              viewBox="0 0 400 150"
              // Keep the horizon: wide screens crop the nearest lights, narrow ones the sides.
              preserveAspectRatio="xMidYMin slice"
            >
              <defs>
                <filter id="intro-glow" x="-200%" y="-200%" width="500%" height="500%">
                  <feGaussianBlur stdDeviation="1.3" />
                </filter>
                <linearGradient id="intro-strip" gradientUnits="userSpaceOnUse" x1="0" y1="17" x2="0" y2="78">
                  <stop offset="0" stopColor="#1a2148" stopOpacity="0" />
                  <stop offset="0.35" stopColor="#141a3a" stopOpacity="0.7" />
                  <stop offset="1" stopColor="#0c1026" stopOpacity="0.95" />
                </linearGradient>
                <linearGradient id="intro-sheen" gradientUnits="userSpaceOnUse" x1="0" y1="17" x2="0" y2="78">
                  <stop offset="0" stopColor="#ffb98a" stopOpacity="0.1" />
                  <stop offset="0.5" stopColor="#8fa2ff" stopOpacity="0.05" />
                  <stop offset="1" stopColor="#8fa2ff" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* Asphalt, a shade lighter than the ground, with a wet sheen towards the viewer. */}
              <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.6, delay: 0.25 }}>
                <polygon points={SURFACE} fill="url(#intro-strip)" />
                <polygon points={SURFACE} fill="url(#intro-sheen)" />
                {RUNWAY.marks.map((mark, i) => (
                  <polygon key={i} points={mark.points} fill="#e9edf7" opacity={mark.opacity} />
                ))}
              </motion.g>
              {RUNWAY.lamps.map((lamp, i) => (
                <motion.g
                  key={i}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.9, delay: lamp.at, ease: 'easeOut' }}
                >
                  <circle cx={lamp.x} cy={lamp.y} r={lamp.r * 3.4} fill={lamp.color} opacity="0.3" filter="url(#intro-glow)" />
                  <circle cx={lamp.x} cy={lamp.y} r={lamp.r} fill={lamp.color} />
                  <circle cx={lamp.x} cy={lamp.y} r={lamp.r * 0.45} fill="#ffffff" opacity="0.9" />
                </motion.g>
              ))}
            </svg>

            {/* Fog banks drifting across the horizon, thickening as the readout falls. */}
            <motion.div
              className="absolute inset-x-[-25%] top-[44%] h-[30%]"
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
                {tr('8 airports')}<span className="hidden sm:inline"> {tr('· Amritsar to Guwahati')}</span>
                <span className="h-px w-8 bg-mist-50/30" />
              </motion.p>

              {/* The logo at full size: the name swings up, then its three fog bars draw in
                  under it from the left, each a little later, shorter and fainter. */}
              <div className="relative mt-5 text-[5.2rem] text-mist-50 sm:text-[10.5rem]">
                <div className="display relative flex justify-center">
                  <Letters text="Fog" delay={0.35} />
                  <Letters text="cast" delay={0.55} className="italic" />
                </div>
                <svg
                  viewBox="0 0 100 12"
                  preserveAspectRatio="none"
                  fill="none"
                  strokeLinecap="round"
                  className="absolute left-[0.04em] top-[0.98em] h-[0.2em] w-[66%] overflow-visible"
                >
                  {BARS.map((bar, i) => (
                    <motion.path
                      key={i}
                      d={bar.d}
                      stroke={bar.warm ? 'var(--color-runway)' : 'currentColor'}
                      strokeWidth="2.4"
                      vectorEffect="non-scaling-stroke"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: bar.opacity }}
                      transition={{ duration: 1.1, delay: 1.0 + i * 0.18, ease: [0.22, 1, 0.36, 1] }}
                    />
                  ))}
                </svg>
              </div>

              <motion.p
                className="mt-8 max-w-md text-base text-mist-200 sm:mt-12 sm:text-lg"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 1, delay: 1.1 }}
              >
                {tr("Dense fog at north India's airports, forecast")} <em className="display text-[1.15em] italic">{tr('48 hours')}</em> {tr('ahead')}
              </motion.p>

              <motion.div
                className="mt-7 flex items-center gap-4"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.8, delay: 1.3 }}
              >
                <span className="eyebrow">{tr('Visibility')}</span>
                <span
                  className="figure w-[4.6ch] text-right text-4xl !font-light transition-colors duration-700"
                  style={{ color: visibility <= 600 ? 'var(--color-risk-high)' : 'var(--color-mist-50)' }}
                >
                  {visibility.toLocaleString('en-IN')}
                </span>
                <span className="eyebrow">m</span>
              </motion.div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
