/** Kinetic type: lines that rise out of a mask word by word, and an airport-board ticker. */
import { motion, useReducedMotion } from 'motion/react'
import type { ElementType } from 'react'
import { BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import { fmtIstClock } from '../lib/time'
import type { HourRisk } from '../lib/trip'
import { cx } from './cx'

/**
 * Text whose words slide up from behind a mask in sequence. The full text is the accessible
 * name; the animated pieces are hidden from assistive technology.
 */
export function Reveal({
  text,
  as: Tag = 'span',
  className,
  delay = 0,
  id,
}: {
  text: string
  as?: ElementType
  className?: string
  delay?: number
  id?: string
}) {
  const reduced = useReducedMotion() ?? false
  if (reduced) {
    return (
      <Tag id={id} className={className}>
        {text}
      </Tag>
    )
  }
  return (
    <Tag id={id} className={className} aria-label={text}>
      {text.split(' ').map((word, i) => (
        <span key={`${word}-${i}`} aria-hidden="true" className="inline-block overflow-hidden pb-[0.12em] align-bottom">
          <motion.span
            className="inline-block will-change-transform"
            initial={{ y: '115%', rotate: 7, opacity: 0 }}
            animate={{ y: '0%', rotate: 0, opacity: 1 }}
            transition={{ duration: 1.05, delay: delay + i * 0.07, ease: [0.19, 1, 0.22, 1] }}
          >
            {word}
            {'\u00a0'}
          </motion.span>
        </span>
      ))}
    </Tag>
  )
}

/** An endless strip of the coming hours, like a departure board. Decorative: the chart and
 * table carry the same data accessibly. */
export function HourTicker({ hours, className }: { hours: HourRisk[]; className?: string }) {
  const items = hours.slice(0, 24)
  if (items.length === 0) return null
  const strip = (hidden: boolean) => (
    <ul className="flex shrink-0 items-center gap-3 pr-3" aria-hidden={hidden || undefined}>
      {items.map((hour) => {
        const band = riskBand(hour.probability)
        return (
          <li
            key={hour.time.getTime()}
            className="flex items-center gap-2.5 rounded-full border border-white/10 bg-night-950/40 px-4 py-2 backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: BAND_COLOR[band], boxShadow: `0 0 10px ${BAND_COLOR[band]}` }} />
            <span className="text-sm font-semibold tracking-wide text-mist-100">{fmtIstClock(hour.time)}</span>
            <span className="text-sm font-semibold" style={{ color: BAND_COLOR[band] }}>
              {fmtPercent(hour.probability)}
            </span>
          </li>
        )
      })}
    </ul>
  )
  return (
    <div className={cx('ticker-mask relative -mx-4 overflow-hidden sm:-mx-6', className)} aria-hidden="true">
      <div className="ticker flex w-max">
        {strip(true)}
        {strip(true)}
      </div>
    </div>
  )
}
