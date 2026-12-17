/** The curtain that passes between screens. */
import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import type { Route } from '../hooks/useHashRoute'

const ROUTE_LABEL: Record<Route, { index: string; lead: string; word: string }> = {
  forecast: { index: '01', lead: 'The', word: 'forecast' },
  trip: { index: '02', lead: 'Trip', word: 'check' },
  assistant: { index: '03', lead: 'The', word: 'assistant' },
  replay: { index: '04', lead: 'The', word: 'replay' },
}
const SLATS = [0, 1, 2, 3, 4, 5]
const DURATION = 1.5

/**
 * The transition between screens: dark slats rise one after another to cover the page, the
 * name of the destination comes up, and the slats carry on upwards to reveal it.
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
          className="h-full flex-1 border-x border-mist-50/10 bg-night-950"
          initial={{ y: '101%' }}
          animate={{ y: ['101%', '0%', '0%', '-101%'] }}
          transition={{
            duration: DURATION,
            // Closed from about 0.75 s to 0.96 s: the 3D scene cuts to its new view at 0.8 s.
            times: [0, 0.33, 0.64, 1],
            ease: [0.76, 0, 0.24, 1],
            delay: slat * 0.05,
          }}
        />
      ))}
      <motion.div
        className="absolute inset-0 grid place-items-center"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: [0, 1, 1, 0], scale: [0.9, 1, 1, 1.15] }}
        transition={{ duration: DURATION, times: [0.2, 0.38, 0.66, 0.8] }}
      >
        <div className="text-center">
          <div className="text-sm tracking-[0.4em] text-mist-300">{label.index} / 04</div>
          <div className="display mt-2 text-[16vw] text-mist-50 sm:text-[10rem]">
            {label.lead} <em className="text-runway">{label.word}</em>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
