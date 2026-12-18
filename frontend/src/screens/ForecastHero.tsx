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
import { Badge, RiskPill, RiskRing } from '../components/ui'
import { STALE_AFTER_MIN } from '../lib/forecastStore'
import { BAND_ADVICE, BAND_COLOR, BAND_LABEL, type RiskBand } from '../lib/risk'
import { fmtAge, fmtIst, fmtIstClock, relativeIstDay } from '../lib/time'
import type { HourRisk } from '../lib/trip'

const VERDICT: Record<RiskBand, string> = { high: 'likely', moderate: 'possible', low: 'unlikely' }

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
        <div className="eyebrow flex flex-wrap items-center gap-x-6 gap-y-2 pt-3">
          <span className="flex items-center gap-2.5 text-mist-100">
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-runway" />
            Fog outlook, next 48 hours
          </span>
          <span>Issued {fmtIstClock(issued)} IST</span>
        </div>

        <motion.div
          className={cx(pin && 'absolute inset-x-0 top-[12%]')}
          style={pin ? { opacity: titleOpacity, filter: titleFilter } : undefined}
        >
          <h1 id="forecast-heading" aria-label={headline} className="[filter:drop-shadow(0_2px_18px_rgb(5_7_20/0.7))]">
            <motion.span className="block" style={pin ? { x: lineAX } : undefined}>
              <Letters text="Dense fog" delay={0.2} className="display text-[min(17vw,11rem,23svh)] leading-[0.92]" />
            </motion.span>
            <motion.span className="block pl-[0.5em]" style={pin ? { x: lineBX } : undefined}>
              <Letters
                text={VERDICT[band]}
                delay={0.65}
                className="display outline-type italic text-[min(17vw,11rem,23svh)] leading-[0.92]"
              />
            </motion.span>
          </h1>
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 1.5, duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
            className="mt-6 max-w-xl"
          >
            {/* The answer at a glance, before any scrolling: how likely, and when. */}
            <div className="flex items-center gap-5">
              <RiskRing value={peak.probability} color={color} size={68} />
              <p className="figure text-6xl !font-light sm:text-7xl" style={{ color }}>
                {Math.round(peak.probability * 100)}
                <span className="ml-0.5 text-[0.42em] font-normal tracking-normal">%</span>
              </p>
              <div className="border-l border-mist-50/20 pl-5">
                <p className="eyebrow">Peak chance of dense fog</p>
                <p className="mt-1.5 text-lg text-mist-50 first-letter:uppercase">{when}</p>
                <p className="mt-1 text-sm text-mist-100">{BAND_ADVICE[band]}</p>
              </div>
            </div>
          </motion.div>
        </motion.div>

        {/* The figure that comes up out of the fog. */}
        <motion.div
          // On wider screens the figure sits left of centre, clear of the aircraft on the right.
          className={cx('grid place-items-center', pin && 'pointer-events-none absolute inset-0 md:justify-items-start md:pl-[6%]')}
          style={pin ? { scale: figureScale, opacity: figureOpacity } : undefined}
        >
          <div className="text-center">
            <p className="eyebrow">Peak chance of dense fog</p>
            <p
              className="figure flex items-start justify-center text-[min(44vw,19rem)] !font-light !tracking-[-0.05em] leading-[0.9]"
              // A soft shadow lifts the figure off the fog. drop-shadow, not text-shadow:
              // the digit wheels would clip a text-shadow.
              style={{ color, filter: 'drop-shadow(0 10px 50px rgb(6 8 10 / 0.55))' }}
            >
              <Roll value={String(Math.round(peak.probability * 100))} />
              <span className="mt-[0.16em] text-[0.26em] font-light tracking-normal">%</span>
            </p>
            <p className="mt-2 text-base text-mist-100">{fmtIst(peak.time)}</p>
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
              className="flex items-center gap-3 text-sm font-medium text-mist-100"
              style={pin ? { opacity: cueOpacity } : undefined}
            >
              <span className="grid h-11 w-11 animate-bob place-items-center rounded-full border border-mist-50/25">
                <ArrowIcon width={16} height={16} className="rotate-90" />
              </span>
              Scroll to begin the descent
            </motion.a>
            <motion.ul
              className="hidden items-center gap-5 text-xs text-mist-200 sm:flex"
              style={pin ? { opacity: cueOpacity } : undefined}
            >
              <li className="text-mist-400">Each pair of runway lights is one hour ahead</li>
              {(['low', 'moderate', 'high'] as const).map((key) => (
                <li key={key} className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: BAND_COLOR[key] }} />
                  {BAND_LABEL[key]}
                </li>
              ))}
            </motion.ul>
          </div>
          <HourTicker hours={hours} className="-mx-5 mt-6 border-y border-mist-50/10 py-3 sm:-mx-8" />
        </div>
      </div>
    </section>
  )
}
