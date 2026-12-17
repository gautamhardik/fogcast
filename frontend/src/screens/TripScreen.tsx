import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useMemo, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { ArrowIcon, CalendarIcon, ChatIcon, CheckIcon, CopyIcon, ShareIcon } from '../components/icons'
import { cx } from '../components/cx'
import { Roll } from '../components/kinetic'
import { Card, ErrorNote, linkButtonClass, RiskPill, Segmented } from '../components/ui'
import { useNow } from '../hooks/useNow'
import { useForecast } from '../lib/forecastStore'
import { BAND_ADVICE, BAND_COLOR, fmtPercent } from '../lib/risk'
import { downloadTextFile, icsEvent, shareLinks } from '../lib/share'
import { fmtDuration, fmtIst, fmtIstClock, fmtIstDay, HOUR_MS, istInputValue, parseIst } from '../lib/time'
import { assess, leaveBy, saferWindows, type Direction, type HourRisk } from '../lib/trip'
import { setSceneFog, setSceneHours } from '../scene/store'

type Scope = 'domestic' | 'international'

/** A sensible first example: the riskiest hour, so the card shows what it can do. */
function defaultFlightTime(hours: HourRisk[], now: Date): string {
  // Far enough ahead that a leave-by time is still in the future.
  const later = hours.filter((h) => h.time.getTime() - now.getTime() > 5 * HOUR_MS)
  const peak = later.length ? later.reduce((b, h) => (h.probability > b.probability ? h : b)) : null
  const base = peak ? peak.time : new Date(now.getTime() + 8 * HOUR_MS)
  return istInputValue(new Date(Math.round(base.getTime() / (5 * 60_000)) * 5 * 60_000))
}

function Breakdown({ parts }: { parts: { label: string; minutes: number; color: string }[] }) {
  const total = parts.reduce((sum, p) => sum + p.minutes, 0)
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-xl bg-white/10" aria-hidden="true">
        {parts.map((part, i) => (
          <motion.div
            key={part.label}
            initial={{ width: 0 }}
            animate={{ width: `${(part.minutes / total) * 100}%` }}
            transition={{ duration: 0.9, delay: 0.15 * i, ease: [0.22, 1, 0.36, 1] }}
            style={{ background: part.color }}
            className="h-full border-r border-night-900 last:border-0"
          />
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
        {parts.map((part) => (
          <div key={part.label}>
            <dt className="flex items-center gap-1.5 text-mist-300">
              <span className="h-2 w-2 rounded-xl" style={{ background: part.color }} />
              {part.label}
            </dt>
            <dd className="mt-0.5 text-base font-semibold text-mist-50">{fmtDuration(part.minutes)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function TripScreen() {
  const { forecast, hours, loading, error, reload } = useForecast()
  const now = useNow()
  const formId = useId()
  const [flight, setFlight] = useState('')
  const [direction, setDirection] = useState<Direction>('departure')
  const [scope, setScope] = useState<Scope>('domestic')
  const [travel, setTravel] = useState(60)
  const [copied, setCopied] = useState(false)

  const flightValue = flight || (hours.length ? defaultFlightTime(hours, now) : '')
  const result = useMemo(() => {
    if (!flightValue || hours.length === 0) return null
    try {
      const when = parseIst(flightValue, now)
      const assessment = assess(hours, when, direction)
      if (!assessment.covered) return { when, assessment, plan: null, safer: [] }
      const plan = direction === 'departure' ? leaveBy(when, assessment.band, travel, scope === 'international') : null
      return { when, assessment, plan, safer: saferWindows(hours, when) }
    } catch {
      return null
    }
    // `now` only anchors parsing; recomputing every tick would restart the animations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flightValue, hours, direction, travel, scope])

  const covered = result?.assessment.covered ? result.assessment : null
  useEffect(() => {
    if (covered) setSceneFog(covered.peakProbability)
  }, [covered])
  useEffect(() => {
    setSceneHours(hours.map((h) => h.probability))
  }, [hours])

  if (loading && !forecast) return <div className="skeleton h-96 rounded-2xl" aria-busy="true" />
  if (!forecast || hours.length === 0) {
    return <ErrorNote message={error ?? 'No forecast is available right now.'} onRetry={reload} />
  }

  const first = hours[0] as HourRisk
  const last = hours[hours.length - 1] as HourRisk
  const plan = result?.plan ?? null
  const shareText =
    covered && result
      ? `Fog risk for my ${direction} at ${covered.flightTime} (Delhi) is ${covered.band}: ${fmtPercent(covered.peakProbability)} around ${fmtIstClock(covered.peak.time)}.` +
        (plan ? ` I plan to leave by ${fmtIstClock(plan.leaveAt)} IST.` : '')
      : ''
  const links = shareText ? shareLinks(shareText, 'Fog risk for my flight') : null

  async function copy() {
    if (!links) return
    try {
      await navigator.clipboard.writeText(links.text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:items-start">
      <Card index={0} aria-labelledby="trip-heading" className="lg:sticky lg:top-24">
        <p className="eyebrow">Trip check · no sign-in</p>
        <h1 id="trip-heading" className="display mt-3 text-4xl leading-[1.05] sm:text-5xl">
          Will fog affect my flight?
        </h1>
        <form className="mt-7 grid gap-6" onSubmit={(event) => event.preventDefault()}>
          <div>
            <label htmlFor={`${formId}-time`} className="eyebrow mb-2 block">
              Flight time (IST)
            </label>
            <input
              id={`${formId}-time`}
              type="datetime-local"
              value={flightValue}
              min={istInputValue(first.time)}
              max={istInputValue(last.time)}
              step={300}
              onChange={(event) => setFlight(event.target.value)}
              className="glass-soft min-h-12 w-full rounded-2xl px-4 text-lg font-semibold text-mist-50"
              aria-describedby={`${formId}-time-help`}
            />
            <p id={`${formId}-time-help`} className="mt-2 text-xs text-mist-300">
              The forecast covers {fmtIst(first.time)} to {fmtIst(last.time)}.
            </p>
          </div>
          <Segmented
            label="I am"
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'departure', label: 'Departing' },
              { value: 'arrival', label: 'Arriving' },
            ]}
          />
          <div className={cx('grid gap-6 transition-opacity duration-500', direction === 'arrival' && 'opacity-40')}>
            <Segmented
              label="Flight type"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'domestic', label: 'Domestic' },
                { value: 'international', label: 'International' },
              ]}
            />
            <div>
              <div className="mb-1 flex items-baseline justify-between">
                <label htmlFor={`${formId}-travel`} className="eyebrow">
                  Travel time to the airport
                </label>
                <output htmlFor={`${formId}-travel`} className="text-lg font-semibold">
                  {fmtDuration(travel)}
                </output>
              </div>
              <input
                id={`${formId}-travel`}
                type="range"
                min={5}
                max={300}
                step={5}
                value={travel}
                onChange={(event) => setTravel(Number(event.target.value))}
                className="range"
                style={{ '--fill': `${((travel - 5) / 295) * 100}%` } as React.CSSProperties}
                aria-valuetext={fmtDuration(travel)}
              />
            </div>
          </div>
          {direction === 'arrival' && (
            <p className="-mt-3 text-xs text-mist-300">Flight type and travel time apply to departures only.</p>
          )}
        </form>
      </Card>

      <div className="grid min-w-0 gap-5" aria-live="polite">
        {result && !result.assessment.covered && <ErrorNote message={result.assessment.note} />}
        {!result && <ErrorNote message="Enter a flight date and time to check it." />}
        <AnimatePresence mode="popLayout">
          {covered && result && (
            <motion.div key={direction} className="grid min-w-0 gap-5" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.45 }}>
              <Card tilt index={0} aria-labelledby="trip-result">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="eyebrow">
                      {direction === 'departure' ? 'Departure' : 'Arrival'} · {covered.flightTime}
                    </p>
                    <h2 id="trip-result" className="display mt-2 text-3xl sm:text-4xl">
                      {BAND_ADVICE[covered.band]}
                    </h2>
                  </div>
                  <RiskPill band={covered.band} />
                </div>
                <div className="mt-6 flex flex-wrap items-end gap-x-10 gap-y-4">
                  <div>
                    <p className="eyebrow">Peak chance of dense fog</p>
                    <p className="display flex items-start text-8xl leading-none" style={{ color: BAND_COLOR[covered.band], filter: `drop-shadow(0 0 30px ${BAND_COLOR[covered.band]}88)` }}>
                      <Roll value={String(Math.round(covered.peakProbability * 100))} />
                      <span className="text-[0.45em]">%</span>
                    </p>
                  </div>
                  <p className="max-w-xs pb-1 text-sm text-mist-200">
                    Highest around {fmtIstClock(covered.peak.time)} IST, within the window that matters for{' '}
                    {direction === 'departure' ? 'the drive, boarding and take-off (3 h before to 1 h after)' : 'approach and landing (1 h either side)'}.
                  </p>
                </div>
                <div className="mt-5">
                  <RiskChart
                    hours={hours}
                    label="Fog risk around your flight"
                    height={230}
                    domain={[new Date(result.when.getTime() - 12 * HOUR_MS), new Date(result.when.getTime() + 12 * HOUR_MS)]}
                    highlight={{
                      start: new Date(result.when.getTime() - (direction === 'departure' ? 3 : 1) * HOUR_MS),
                      end: new Date(result.when.getTime() + HOUR_MS),
                      label: 'Your window',
                    }}
                    showPeak={false}
                    animateIn={false}
                  />
                </div>
              </Card>

              {plan && (
                <Card tilt index={1} aria-labelledby="leave-heading">
                  <p className="eyebrow">Leave by</p>
                  <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
                    <h2 id="leave-heading" className="display text-6xl leading-none text-mist-50 sm:text-7xl">
                      <Roll value={fmtIstClock(plan.leaveAt)} />
                      <span className="ml-3 text-xl text-mist-300">{fmtIstDay(plan.leaveAt)}</span>
                    </h2>
                    <button
                      type="button"
                      className={linkButtonClass}
                      onClick={() =>
                        downloadTextFile(
                          'leave-for-airport.ics',
                          icsEvent('Leave for the airport', plan.leaveAt, 30, shareText),
                          'text/calendar',
                        )
                      }
                    >
                      <CalendarIcon width={16} height={16} /> Add reminder
                    </button>
                  </div>
                  <div className="mt-6">
                    <Breakdown
                      parts={[
                        { label: 'Fog margin', minutes: plan.breakdownMinutes.fogMargin, color: BAND_COLOR[covered.band] },
                        { label: 'On the road', minutes: plan.breakdownMinutes.travel, color: '#ff5a1f' },
                        { label: 'At the airport', minutes: plan.breakdownMinutes.airportBuffer, color: '#d3c8b4' },
                      ]}
                    />
                  </div>
                  <p className="mt-4 text-xs text-mist-400">{plan.assumptions}</p>
                </Card>
              )}

              <Card index={2} aria-labelledby="safer-heading">
                <h2 id="safer-heading" className="text-xl font-semibold">
                  Lower-risk times nearby
                </h2>
                <p className="mt-1 text-sm text-mist-300">Spells of two hours or more under 10%, within 12 hours of your flight.</p>
                {result.safer.length > 0 ? (
                  <ul className="mt-4 grid gap-2">
                    {result.safer.map((w) => (
                      <li key={w.from} className="glass-soft flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3">
                        <span className="font-semibold text-mist-50">
                          {fmtIstDay(w.start)}, {fmtIstClock(w.start)} – {fmtIstClock(w.end)}
                        </span>
                        <span className="text-sm text-risk-low">at most {fmtPercent(w.maxProbability)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-4 text-mist-200">No two-hour spell under 10% is forecast within 12 hours of this time.</p>
                )}
              </Card>

              {links && (
                <Card index={3} className="!p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="eyebrow mr-2 inline-flex items-center gap-2">
                      <ShareIcon width={16} height={16} /> Share this
                    </span>
                    <a className={linkButtonClass} href={links.whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                    <a className={linkButtonClass} href={links.sms}>SMS</a>
                    <a className={linkButtonClass} href={links.email}>Email</a>
                    <button type="button" className={linkButtonClass} onClick={() => void copy()}>
                      {copied ? <CheckIcon width={16} height={16} /> : <CopyIcon width={16} height={16} />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <a className={cx(linkButtonClass, 'ml-auto')} href="#/assistant">
                      <ChatIcon width={16} height={16} /> Ask the assistant <ArrowIcon width={14} height={14} />
                    </a>
                  </div>
                </Card>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
