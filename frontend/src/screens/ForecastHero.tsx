/**
 * The forecast hero. It stays pinned for a couple of screen-heights of scrolling while the
 * camera flies the approach: the headline splits and dissolves into the fog, and the peak
 * risk figure comes up out of it. Under prefers-reduced-motion it is a plain static block.
 */
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { useRef } from 'react'
import { cx } from '../components/cx'
import { AlertIcon, ArrowIcon, ClockIcon } from '../components/icons'
import { HourTicker, Letters, Roll } from '../components/kinetic'
import { Badge, RiskPill } from '../components/ui'
import { STALE_AFTER_MIN } from '../lib/forecastStore'
import { BAND_ADVICE, BAND_COLOR, BAND_LABEL, type RiskBand } from '../lib/risk'
import { fmtAge, fmtIst, fmtIstClock, relativeIstDay } from '../lib/time'
import type { HourRisk } from '../lib/trip'

const VERDICT: Record<RiskBand, string> = { high: 'Likely', moderate: 'Possible', low: 'Unlikely' }

export interface ForecastHeroProps {
  /** Full sentence used as the heading's accessible name. */
  headline: string
  peak: HourRisk
  band: RiskBand
  hours: HourRisk[]
  now: Date
  issued: Date
  ageMinutes: number
  stale: boolean
  degraded: boolean
}

export function ForecastHero({ headline, peak, band, hours, now, issued, ageMinutes, stale, degraded }: ForecastHeroProps) {
  const reduced = useReducedMotion() ?? false
  const track = useRef<HTMLElement>(null)
  const { scrollYProgress: p } = useScroll({ target: track, offset: ['start start', 'end end'] })

  const lineAX = useTransform(p, [0.04, 0.5], ['0%', '-60%'])
  const lineBX = useTransform(p, [0.04, 0.5], ['0%', '60%'])
  const titleOpacity = useTransform(p, [0.12, 0.45], [1, 0])
  const titleFilter = useTransform(p, [0.08, 0.45], ['blur(0px)', 'blur(22px)'])
  const figureScale = useTransform(p, [0.18, 0.72], [0.22, 1])
  const figureOpacity = useTransform(p, [0.2, 0.48], [0, 1])
  const detailOpacity = useTransform(p, [0.62, 0.8], [0, 1])
  const detailY = useTransform(p, [0.62, 0.8], [40, 0])
  const cueOpacity = useTransform(p, [0, 0.07], [1, 0])
  const pin = !reduced
  const color = BAND_COLOR[band]
  const when = band === 'low' ? 'Next 48 hours' : `${relativeIstDay(peak.time, now)} · around ${fmtIstClock(peak.time)} IST`

  return (
    <section ref={track} aria-labelledby="forecast-heading" className={cx('relative', pin && 'h-[280svh]')}>
      <div
        className={cx(
          'flex flex-col justify-between',
          pin ? 'sticky top-20 h-[calc(100svh-5rem)] pb-24 md:pb-6' : 'gap-10 py-6',
        )}
      >
        <div className="eyebrow flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 [text-shadow:0_1px_12px_rgb(4_3_2/0.9)]">
          <span className="flex items-center gap-2 text-runway">
            <span className="h-2 w-2 animate-blink bg-runway" />
            Fog advisory
          </span>
          <span>28.5665° N 77.1031° E</span>
          <span>Issued {fmtIstClock(issued)} IST</span>
        </div>

        <motion.div
          className={cx(pin && 'absolute inset-x-0 top-[13%] sm:top-[11%]')}
          style={pin ? { opacity: titleOpacity, filter: titleFilter } : undefined}
        >
          <h1 id="forecast-heading" aria-label={headline} className="[filter:drop-shadow(0_6px_40px_rgb(4_3_2/0.8))]">
            <motion.span className="block" style={pin ? { x: lineAX } : undefined}>
              <Letters text="Dense fog" delay={0.15} className="display text-[min(17vw,13rem)]" />
            </motion.span>
            <motion.span className="block sm:pl-[12%]" style={pin ? { x: lineBX } : undefined}>
              <Letters text={VERDICT[band]} delay={0.5} className="display outline-type text-[min(17vw,13rem)]" />
            </motion.span>
          </h1>
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 1.2, duration: 0.9 }}
            className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3"
          >
            <p className="mono border-l-2 border-runway pl-4 text-sm uppercase tracking-[0.18em] text-mist-50 sm:text-base">
              {when}
            </p>
            <p className="max-w-sm text-base text-mist-100 [text-shadow:0_1px_14px_rgb(4_3_2/0.9)]">{BAND_ADVICE[band]}</p>
          </motion.div>
        </motion.div>

        {/* The figure that comes up out of the fog. */}
        <motion.div
          className={cx('grid place-items-center', pin && 'pointer-events-none absolute inset-0')}
          style={pin ? { scale: figureScale, opacity: figureOpacity } : undefined}
        >
          <div className="text-center">
            <p className="eyebrow">Peak chance of dense fog</p>
            <p
              className="display flex items-start justify-center text-[min(50vw,27rem)] leading-[0.8]"
              // drop-shadow rather than text-shadow: the digit wheels clip a text-shadow.
              style={{ color, filter: `drop-shadow(0 0 60px ${color}aa) drop-shadow(0 0 18px ${color}66)` }}
            >
              <Roll value={String(Math.round(peak.probability * 100))} />
              <span className="mt-[0.08em] text-[0.3em]">%</span>
            </p>
            <p className="mono mt-3 text-sm uppercase tracking-[0.2em] text-mist-50 [text-shadow:0_1px_12px_rgb(4_3_2/0.9)]">
              {fmtIst(peak.time)}
            </p>
          </div>
        </motion.div>

        <div className="relative min-w-0">
          <motion.div
            className="mb-5 flex flex-wrap items-center gap-2"
            style={pin ? { opacity: detailOpacity, y: detailY } : undefined}
          >
            <RiskPill band={band} />
            <Badge>
              <ClockIcon width={14} height={14} />
              Updated {fmtAge(ageMinutes)}
            </Badge>
            {stale && (
              <Badge tone="warn">
                <AlertIcon width={14} height={14} />
                Stale: no update for over {STALE_AFTER_MIN} min
              </Badge>
            )}
            {degraded && (
              <Badge tone="warn">
                <AlertIcon width={14} height={14} />
                Airport reports are delayed, so accuracy is reduced
              </Badge>
            )}
          </motion.div>

          <div className="flex items-end justify-between gap-6">
            <motion.a
              href="#timeline-heading"
              className="mono flex items-center gap-3 text-xs font-bold uppercase tracking-[0.2em] text-mist-50"
              style={pin ? { opacity: cueOpacity } : undefined}
            >
              <span className="grid h-11 w-11 animate-bob place-items-center border border-runway bg-night-950/60 text-runway">
                <ArrowIcon width={18} height={18} className="rotate-90" />
              </span>
              Scroll to descend
            </motion.a>
            <ul className="mono hidden gap-5 text-[10px] font-bold uppercase tracking-[0.16em] text-mist-200 sm:flex">
              <li className="text-mist-400">Runway lights = hours ahead</li>
              {(['low', 'moderate', 'high'] as const).map((key) => (
                <li key={key} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5" style={{ background: BAND_COLOR[key], boxShadow: `0 0 12px ${BAND_COLOR[key]}` }} />
                  {BAND_LABEL[key]}
                </li>
              ))}
            </ul>
          </div>
          <HourTicker hours={hours} className="-mx-4 mt-5 sm:-mx-6" />
        </div>
      </div>
    </section>
  )
}
