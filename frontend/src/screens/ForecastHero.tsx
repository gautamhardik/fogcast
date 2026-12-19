/**
 * The opening screen: the answer first. One line says whether dense fog is coming, one large
 * figure says how likely, and one line says when. Everything else on the page is detail.
 */
import { tr, trf } from '../lib/i18n'
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { useRef } from 'react'
import { AlertIcon, ArrowIcon, ClockIcon, PlaneIcon } from '../components/icons'
import { HourTicker, Letters, Roll } from '../components/kinetic'
import { Badge, RiskRing } from '../components/ui'
import { routeHref } from '../hooks/useHashRoute'
import { STALE_AFTER_MIN, useAirport } from '../lib/forecastStore'
import { BAND_ADVICE, BAND_COLOR, type RiskBand } from '../lib/risk'
import { catchRate, isLowConfidence } from '../lib/skill'
import { fmtAge, fmtIstClock, relativeIstDay } from '../lib/time'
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
  const airport = useAirport()
  const root = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: root, offset: ['start start', 'end start'] })
  // As the hero leaves, the headline drifts up and thins out like mist.
  const drift = useTransform(scrollYProgress, [0, 1], [0, -90])
  const fade = useTransform(scrollYProgress, [0, 0.75], [1, 0])
  const figureDrift = useTransform(scrollYProgress, [0, 1], [0, -40])
  const color = BAND_COLOR[band]
  const lowConfidence = isLowConfidence(airport.code)
  const when = band === 'low' ? tr('over the next 48 hours') : `${tr(relativeIstDay(peak.time, now))}, ${tr('around')} ${fmtIstClock(peak.time)} IST`
  const rise = (delay: number) => ({
    initial: reduced ? false : ({ opacity: 0, y: 26 } as const),
    animate: { opacity: 1, y: 0 },
    transition: { delay, duration: 1.1, ease: [0.22, 1, 0.36, 1] as const },
  })

  return (
    <section ref={root} aria-labelledby="forecast-heading" className="relative flex min-h-[calc(100svh-5rem)] flex-col justify-between gap-10 pb-24 pt-10 md:pb-8">
      <motion.p {...rise(0.1)} className="eyebrow flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="flex items-center gap-2.5 text-mist-100">
          <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-runway" />
          {airport.name} · {airport.iata}
        </span>
        <span>{tr('Issued')} {fmtIstClock(issued)} IST</span>
      </motion.p>

      <div className="grid items-end gap-10 lg:grid-cols-[1.25fr_1fr]">
        <motion.div style={reduced ? undefined : { y: drift, opacity: fade }}>
          <h1 id="forecast-heading" aria-label={headline}>
            <Letters text={tr('Dense fog is')} delay={0.15} className="display block text-[min(15vw,8.5rem)] leading-[0.95] text-mist-50" />
            <Letters text={tr(VERDICT[band])} delay={0.5} className="display block text-[min(19vw,11rem)] italic leading-[0.9]" style={{ color }} />
          </h1>
          <motion.p {...rise(1.05)} className="mt-6 max-w-md text-xl text-mist-200 first-letter:uppercase">
            {when}. <span className="text-mist-300">{BAND_ADVICE[band]}</span>
          </motion.p>
          <motion.div {...rise(1.2)} className="mt-8 flex flex-wrap items-center gap-3">
            <a
              href={routeHref('trip')}
              className="group inline-flex min-h-12 items-center gap-2.5 rounded-full bg-mist-50 px-6 text-sm font-medium text-night-800 shadow-lg shadow-mist-50/20 transition-transform duration-300 hover:-translate-y-0.5"
            >
              <PlaneIcon width={17} height={17} className="transition-transform duration-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              {tr('Check my flight')}
            </a>
            <a
              href={routeHref('assistant')}
              className="inline-flex min-h-12 items-center gap-2 rounded-full border border-mist-50/15 bg-night-800/60 px-6 text-sm font-medium text-mist-50 backdrop-blur-md transition-colors duration-300 hover:bg-night-800"
            >
              {tr('Ask in plain words')}
              <ArrowIcon width={15} height={15} />
            </a>
          </motion.div>
        </motion.div>

        <motion.div {...rise(0.8)} style={reduced ? undefined : { y: figureDrift }} className="justify-self-start lg:justify-self-end lg:pb-2">
          <p className="eyebrow">{tr('Peak chance of dense fog')}</p>
          <div className="mt-3 flex items-center gap-5">
            <RiskRing value={peak.probability} color={color} size={76} />
            <p className="figure flex items-start text-[5rem] !font-light !tracking-[-0.05em] sm:text-[6rem]" style={{ color }}>
              <Roll value={String(Math.round(peak.probability * 100))} />
              <span className="mt-[0.2em] text-[0.3em] font-normal tracking-normal">%</span>
            </p>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge>
              <ClockIcon width={14} height={14} />
              {trf('Updated {age}', { age: fmtAge(ageMinutes) })}
            </Badge>
            {lowConfidence && (
              // Where the model rarely caught fog in testing, say so next to the number, and
              // lead to the airport's track record for the detail.
              <a href={routeHref('replay')} className="rounded-full transition-opacity hover:opacity-80">
                <Badge tone="warn">
                  <AlertIcon width={14} height={14} />
                  {trf('Low confidence here: caught {percent}% of fog hours in testing', { percent: Math.round((catchRate(airport.code) ?? 0) * 100) })}
                </Badge>
              </a>
            )}
            {stale && (
              <Badge tone="warn">
                <AlertIcon width={14} height={14} />
                Stale: no update for over {STALE_AFTER_MIN} min
              </Badge>
            )}
            {degraded && (
              <Badge tone="warn">
                <AlertIcon width={14} height={14} />
                {tr('Airport reports are delayed, so accuracy is reduced')}
              </Badge>
            )}
          </div>
        </motion.div>
      </div>

      <motion.div {...rise(1.4)} className="min-w-0">
        <HourTicker hours={hours} className="-mx-5 border-y border-mist-50/10 py-3 sm:-mx-8" />
      </motion.div>
    </section>
  )
}
