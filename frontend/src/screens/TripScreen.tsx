import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useMemo, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { ArrowIcon, CalendarIcon, ChatIcon, CheckIcon, ClockIcon, CopyIcon, PlaneIcon, ShareIcon } from '../components/icons'
import { cx } from '../components/cx'
import { Roll, Words } from '../components/kinetic'
import { Card, ErrorNote, linkButtonClass, RiskPill, RiskRing, Segmented } from '../components/ui'
import { routeHref } from '../hooks/useHashRoute'
import { useNow } from '../hooks/useNow'
import { useForecast } from '../lib/forecastStore'
import { fogConsequence } from '../lib/landing'
import { BAND_ADVICE, BAND_COLOR, fmtPercent } from '../lib/risk'
import { downloadTextFile, icsEvent, shareLinks } from '../lib/share'
import { fmtDuration, fmtIst, fmtIstClock, fmtIstDay, HOUR_MS, istInputValue, parseIst } from '../lib/time'
import { assess, leaveBy, saferWindows, type Direction, type HourRisk } from '../lib/trip'
import { disablePush, enablePush, pushAvailable, type PushResult } from '../lib/push'
import { isOver, loadWatch, saveWatch, useWatch, type Watch } from '../lib/watch'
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

/** Ready-made flight times, so a first-time visitor can see an answer with one tap. */
function quickFlightTimes(hours: HourRisk[], now: Date): { label: string; value: string }[] {
  const ahead = hours.filter((h) => h.time.getTime() - now.getTime() > 5 * HOUR_MS)
  if (ahead.length === 0) return []
  const round = (moment: Date) => istInputValue(new Date(Math.round(moment.getTime() / (5 * 60_000)) * 5 * 60_000))
  const foggiest = ahead.reduce((best, h) => (h.probability > best.probability ? h : best))
  const clearest = ahead.reduce((best, h) => (h.probability < best.probability ? h : best))
  const picks = [{ label: `Foggiest · ${fmtIstClock(foggiest.time)}`, value: round(foggiest.time) }]
  if (clearest.time.getTime() !== foggiest.time.getTime()) {
    picks.push({ label: `Clearest · ${fmtIstClock(clearest.time)}`, value: round(clearest.time) })
  }
  return picks
}

function Breakdown({ parts }: { parts: { label: string; minutes: number; color: string }[] }) {
  const total = parts.reduce((sum, p) => sum + p.minutes, 0)
  return (
    <div>
      {/* The journey in miniature: a plane taxis along the bar each time the plan changes. */}
      <div className="relative mb-2 h-6" aria-hidden="true">
        <motion.span
          key={parts.map((p) => p.minutes).join('-')}
          className="absolute top-0 -ml-3 text-mist-50"
          initial={{ left: '0%', opacity: 0 }}
          animate={{ left: '100%', opacity: [0, 1, 1, 1] }}
          transition={{ duration: 2.2, delay: 0.3, ease: [0.45, 0, 0.2, 1] }}
        >
          <PlaneIcon width={22} height={22} className="rotate-45" />
        </motion.span>
      </div>
      <div className="flex h-3 overflow-hidden rounded-xl bg-mist-50/10" aria-hidden="true">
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
  const { airport, forecast, hours, loading, error, reload } = useForecast()
  const now = useNow()
  const formId = useId()
  const watch = useWatch()
  // A watched flight at this airport comes back as the form's starting values.
  const [saved] = useState(() => {
    const w = loadWatch()
    return w && w.station === airport.code && !isOver(w, new Date()) ? w : null
  })
  const [flight, setFlight] = useState(saved ? istInputValue(new Date(saved.when)) : '')
  const [direction, setDirection] = useState<Direction>(saved?.direction ?? 'departure')
  const [scope, setScope] = useState<Scope>(saved?.international ? 'international' : 'domestic')
  const [travel, setTravel] = useState(saved?.travelMinutes ?? 60)
  const [copied, setCopied] = useState(false)
  /** Whether alerts with the page closed were switched on for the watched flight. */
  const [alerts, setAlerts] = useState<PushResult | null>(null)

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
  const quickPicks = quickFlightTimes(hours, now)
  const shareText =
    covered && result
      ? `Fog risk for my ${direction} at ${covered.flightTime} (${airport.city}) is ${covered.band}: ${fmtPercent(covered.peakProbability)} around ${fmtIstClock(covered.peak.time)}.` +
        (plan ? ` I plan to leave by ${fmtIstClock(plan.leaveAt)} IST.` : '')
      : ''
  const links = shareText ? shareLinks(shareText, 'Fog risk for my flight') : null

  const watching =
    watch !== null && result !== null && watch.station === airport.code &&
    watch.when === result.when.toISOString() && watch.direction === direction

  function toggleWatch() {
    if (!covered || !result) return
    if (watching) {
      setAlerts(null)
      void disablePush()
      return saveWatch(null)
    }
    const next: Watch = {
      station: airport.code,
      city: airport.city,
      when: result.when.toISOString(),
      direction,
      international: scope === 'international',
      travelMinutes: travel,
      seenProbability: covered.peakProbability,
      seenLeaveAt: plan ? plan.leaveAt.toISOString() : null,
    }
    saveWatch(next)
    // Asked here, on the visitor's own click. With permission the server sends an alert when
    // the risk changes, even with the page closed; without it the watch still shows here.
    if (pushAvailable()) {
      void enablePush(next).then(setAlerts)
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => undefined)
    }
  }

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
          <Words text="Will fog affect *my flight?*" delay={0.9} />
        </h1>
      {/* The answer first, above the controls: it changes the moment anything below does. */}
        {covered && (
          <a
            href="#trip-answer"
            aria-label="Your answer, full details below"
            className="glass-soft mt-6 block rounded-2xl p-5 transition duration-500 hover:border-mist-50/25"
            onClick={(event) => {
              event.preventDefault()
              document.getElementById('trip-answer')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          >
            <div className="flex items-center gap-3 sm:gap-5">
              <RiskRing value={covered.peakProbability} color={BAND_COLOR[covered.band]} size={64} />
              <div>
                <p className="eyebrow">Fog risk</p>
                <p
                  className="figure mt-1.5 flex items-start text-4xl xl:text-5xl !font-light transition-colors duration-700"
                  style={{ color: BAND_COLOR[covered.band] }}
                >
                  <Roll value={String(Math.round(covered.peakProbability * 100))} />
                  <span className="mt-[0.1em] text-[0.45em] font-normal tracking-normal">%</span>
                </p>
              </div>
              {plan && (
                <div className="ml-1 sm:ml-4">
                  <p className="eyebrow">Leave by</p>
                  <p className="figure mt-1.5 flex text-4xl xl:text-5xl !font-light text-mist-50">
                    <Roll value={fmtIstClock(plan.leaveAt)} />
                  </p>
                </div>
              )}
              <ArrowIcon width={18} height={18} className="ml-auto rotate-90 text-mist-300 lg:hidden" />
            </div>
          </a>
        )}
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
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {quickPicks.map((pick) => (
                <button
                  key={pick.label}
                  type="button"
                  onClick={() => setFlight(pick.value)}
                  aria-pressed={flightValue === pick.value}
                  className={cx(
                    'min-h-9 rounded-full border px-3.5 text-sm transition duration-300',
                    flightValue === pick.value
                      ? 'border-mist-50/60 bg-mist-50/15 text-mist-50'
                      : 'border-mist-50/15 text-mist-100 hover:border-mist-50/40',
                  )}
                >
                  {pick.label}
                </button>
              ))}
            </div>
            <p id={`${formId}-time-help`} className="mt-3 text-xs text-mist-300">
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
                  Drive to the airport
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

      <div id="trip-answer" className="grid min-w-0 scroll-mt-24 gap-5" aria-live="polite">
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
                    <p className="figure flex items-start text-8xl leading-none" style={{ color: BAND_COLOR[covered.band] }}>
                      <Roll value={String(Math.round(covered.peakProbability * 100))} />
                      <span className="text-[0.45em]">%</span>
                    </p>
                  </div>
                  <p className="max-w-xs pb-1 text-sm text-mist-200">
                    Highest around {fmtIstClock(covered.peak.time)} IST, within the window that matters for{' '}
                    {direction === 'departure' ? 'the drive, boarding and take-off (3 h before to 1 h after)' : 'approach and landing (1 h either side)'}.
                  </p>
                </div>
                {covered.band !== 'low' && (
                  <p className="mt-4 border-l-2 pl-3 text-sm text-mist-200" style={{ borderColor: BAND_COLOR[covered.band] }}>
                    {fogConsequence(airport.code)}
                  </p>
                )}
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
                    <h2 id="leave-heading" className="figure text-6xl leading-none text-mist-50 sm:text-7xl">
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
                        { label: 'On the road', minutes: plan.breakdownMinutes.travel, color: '#f3b27c' },
                        { label: 'At the airport', minutes: plan.breakdownMinutes.airportBuffer, color: '#cbc9c3' },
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
                    <button type="button" className={cx(linkButtonClass, 'ml-auto')} aria-pressed={watching} onClick={toggleWatch}>
                      {watching ? <CheckIcon width={16} height={16} /> : <ClockIcon width={16} height={16} />}
                      {watching ? 'Watching this flight' : 'Watch this flight'}
                    </button>
                    {watching && alerts !== null && (
                      <span className="text-xs text-mist-300" role="status">
                        {alerts.on
                          ? 'Alerts on, even with this page closed. A first notification was just sent.'
                          : `Alerts are off: ${alerts.reason}.`}
                      </span>
                    )}
                    <a className={linkButtonClass} href={routeHref('assistant')}>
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
