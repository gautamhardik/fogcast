import { tr, trf } from '../lib/i18n'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useMemo, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { ArrowIcon, BellIcon, CalendarIcon, ChatIcon, CheckIcon, CopyIcon, MailIcon, PhoneIcon, PlaneIcon, ShareIcon } from '../components/icons'
import { cx } from '../components/cx'
import { Roll, Words } from '../components/kinetic'
import { TimePicker } from '../components/TimePicker'
import { Card, ErrorNote, linkButtonClass, RiskPill, RiskRing, Segmented } from '../components/ui'
import { routeHref } from '../hooks/useHashRoute'
import { useNow } from '../hooks/useNow'
import { config } from '../config'
import { api, ApiError } from '../lib/api'
import { fillFromFlight, flightNumber } from '../lib/flight'
import { useForecast } from '../lib/forecastStore'
import { fogConsequence } from '../lib/landing'
import { BAND_ADVICE, BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import { downloadTextFile, icsEvent, shareLinks } from '../lib/share'
import { fmtDuration, fmtIst, fmtIstClock, fmtIstDay, fromIst, HOUR_MS, istInputValue, parseIst, relativeIstDay } from '../lib/time'
import { assess, leaveBy, saferWindows, type Direction, type HourRisk } from '../lib/trip'
import { disablePush, enablePush, needsHomeScreen, pushAvailable, type PushResult } from '../lib/push'
import { isOver, loadWatch, saveWatch, useWatch, type Watch } from '../lib/watch'
import { setSceneFog, setSceneHours } from '../scene/store'

type Scope = 'domestic' | 'international'

/** The days the forecast reaches, as IST dates ("2026-12-20") with a label for each. */
function dayOptions(hours: HourRisk[], now: Date): { value: string; label: string }[] {
  const seen = new Map<string, string>()
  for (const h of hours) {
    if (h.time.getTime() < now.getTime()) continue
    const value = istInputValue(h.time).slice(0, 10)
    if (seen.has(value)) continue
    const relative = relativeIstDay(h.time, now)
    const name = relative === 'today' || relative === 'tomorrow' ? relative : fmtIstDay(h.time)
    seen.set(value, tr(`${name.charAt(0).toUpperCase()}${name.slice(1)}`))
  }
  return [...seen].map(([value, label]) => ({ value, label }))
}

interface Checked {
  flight: string
  direction: Direction
  scope: Scope
  travel: number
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
  const { airport, forecast, hours, loading, error, reload, selectAirport } = useForecast()
  const now = useNow()
  const formId = useId()
  const watch = useWatch()
  // A watched flight at this airport comes back as the form's starting values.
  const [saved] = useState(() => {
    const w = loadWatch()
    return w && w.station === airport.code && !isOver(w, new Date()) ? w : null
  })
  const savedAt = saved ? istInputValue(new Date(saved.when)) : ''
  // The form is a draft; the answer below is for the values last checked with the button.
  const [day, setDay] = useState(savedAt.slice(0, 10))
  const [clock, setClock] = useState(savedAt.slice(11, 16))
  const [formDirection, setDirection] = useState<Direction>(saved?.direction ?? 'departure')
  const [formScope, setScope] = useState<Scope>(saved?.international ? 'international' : 'domestic')
  const [formTravel, setTravel] = useState(saved?.travelMinutes ?? 60)
  const [checked, setChecked] = useState<Checked | null>(() =>
    saved
      ? { flight: savedAt, direction: saved.direction, scope: saved.international ? 'international' : 'domestic', travel: saved.travelMinutes }
      : null,
  )
  const [copied, setCopied] = useState(false)
  const [flightNo, setFlightNo] = useState('')
  const [lookup, setLookup] = useState<{ state: 'idle' | 'busy' | 'found' | 'failed'; note: string }>({ state: 'idle', note: '' })
  /** Whether alerts with the page closed were switched on for the watched flight. */
  const [alerts, setAlerts] = useState<PushResult | null>(null)

  const direction = checked?.direction ?? formDirection
  const scope = checked?.scope ?? formScope
  const travel = checked?.travel ?? formTravel
  const flightValue = checked?.flight ?? ''
  const days = dayOptions(hours, now)
  // Most fog trips are tomorrow morning, so that is the first choice when the forecast has it.
  const pickedDay = days.some((d) => d.value === day)
    ? day
    : (days.find((d) => d.label === 'Tomorrow') ?? days[0])?.value ?? ''
  const draft: Checked | null =
    pickedDay && /^\d{2}:\d{2}$/.test(clock)
      ? { flight: `${pickedDay}T${clock}`, direction: formDirection, scope: formScope, travel: formTravel }
      : null
  const changed =
    draft !== null && checked !== null && JSON.stringify(draft) !== JSON.stringify(checked)

  /** Fills the form from a flight number; the traveller still presses Check. */
  async function findFlight() {
    const number = flightNumber(flightNo)
    if (!number) {
      setLookup({ state: 'failed', note: tr('Enter a flight number like 6E 2045.') })
      return
    }
    setLookup({ state: 'busy', note: '' })
    try {
      const info = await api.flight(number)
      const fill = info ? fillFromFlight(info, airport.code) : null
      if (!info || !fill) {
        setLookup({ state: 'failed', note: tr('No such flight at these airports in the next few hours. Enter the time below.') })
        return
      }
      if (fill.station !== airport.code) selectAirport(fill.station)
      setDay(fill.flight.slice(0, 10))
      setClock(fill.flight.slice(11, 16))
      setDirection(fill.direction)
      setScope(fill.international ? 'international' : 'domestic')
      setLookup({
        state: 'found',
        note:
          `${info.flight} · ${info.from} → ${info.to} · ${fill.direction === 'departure' ? tr('departs') : tr('lands')} ${fill.flight.slice(11, 16)} IST` +
          (info.status !== 'scheduled' ? ` · ${tr(info.status)}` : '') +
          ` · ${tr('times from aviationstack')}`,
      })
    } catch (error) {
      const limit = error instanceof ApiError && error.status === 429
      setLookup({
        state: 'failed',
        note: limit ? tr('Flight lookup has used its 4 lookups for today. Enter the time below.') : tr('Flight lookup is unavailable right now. Enter the time below.'),
      })
    }
  }

  function check() {
    if (!draft) return
    setChecked(draft)
    // Bring the answer into view on narrow screens, where it sits below the form.
    window.setTimeout(() => {
      if (window.innerWidth < 1024) {
        document.getElementById('trip-answer')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 120)
  }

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
    // Before a flight is checked the trip check shows the forecast's fog.
    setSceneFog('trip', covered ? covered.peakProbability : null)
  }, [covered])
  useEffect(() => {
    setSceneHours('trip', hours.map((h) => h.probability))
  }, [hours])

  if (loading && !forecast) return <div className="skeleton h-96 rounded-2xl" aria-busy="true" />
  if (!forecast || hours.length === 0) {
    return <ErrorNote message={error ?? tr('No forecast is available right now.')} onRetry={reload} />
  }

  const first = hours[0] as HourRisk
  const last = hours[hours.length - 1] as HourRisk
  const plan = result?.plan ?? null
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
    } else if (needsHomeScreen()) {
      setAlerts({
        on: false,
        reason: 'on iPhone, alerts need Fogcast on the Home Screen: tap Share, then Add to Home Screen, open it from there and press Watch again',
      })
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
    <div className="grid gap-5">
      {/* One wide card: the question and its answer on the left, the form on the right. */}
      <Card index={0} aria-labelledby="trip-heading">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-12">
        <div className="flex flex-col">
        <p className="eyebrow">{tr('Trip check · no sign-in')}</p>
        <h1 id="trip-heading" className="display mt-3 text-4xl leading-[1.05] sm:text-5xl">
          <Words text={tr('Will fog affect *my flight?*')} delay={0.9} />
        </h1>
        <p className="mt-4 text-mist-200">
          {tr('Enter your flight. You get the chance of dense fog around it, when to leave home, and clearer times nearby.')}
        </p>
        {!checked && (
          <ol className="mt-6 grid gap-3 border-t border-mist-50/10 pt-6 text-sm text-mist-200">
            {[
              tr('Pick the day and the flight time.'),
              tr('Say whether you are departing or arriving, and how long the drive is.'),
              tr('Press Check my flight.'),
            ].map((step, i) => (
              <li key={step} className="flex gap-3">
                <span className="figure w-4 text-lg leading-5 text-runway">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        )}
        {/* After a check, the answer in brief; the full details follow below the card. */}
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
                <p className="eyebrow whitespace-nowrap">{tr('Fog risk')}</p>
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
                  <p className="eyebrow">{tr('Leave by')}</p>
                  <p className="figure mt-1.5 flex text-4xl xl:text-5xl !font-light text-mist-50">
                    <Roll value={fmtIstClock(plan.leaveAt)} />
                  </p>
                </div>
              )}
              <ArrowIcon width={18} height={18} className="ml-auto rotate-90 text-mist-300" />
            </div>
          </a>
        )}
        </div>
        <form
          className="grid content-start gap-x-6 gap-y-6 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault()
            check()
          }}
        >
          {config.flightLookup && (
            <div className="sm:col-span-2">
              <label htmlFor={`${formId}-number`} className="eyebrow mb-2 block">
                {tr('Flight number (optional)')}
              </label>
              <div className="flex gap-2">
                <input
                  id={`${formId}-number`}
                  value={flightNo}
                  onChange={(event) => setFlightNo(event.target.value.slice(0, 10))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void findFlight()
                    }
                  }}
                  placeholder="6E 2045"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-describedby={`${formId}-number-note`}
                  className="glass-soft min-h-12 min-w-0 flex-1 rounded-2xl px-4 text-base uppercase text-mist-50 placeholder:text-mist-400 placeholder:normal-case focus:outline-none focus:ring-2 focus:ring-mist-50/40"
                />
                <button
                  type="button"
                  onClick={() => void findFlight()}
                  disabled={lookup.state === 'busy' || flightNo.trim() === ''}
                  className="min-h-12 rounded-2xl border border-mist-50/25 px-5 text-sm font-medium text-mist-50 transition duration-300 hover:border-mist-50/60 disabled:opacity-45"
                >
                  {lookup.state === 'busy' ? tr('Finding…') : tr('Find')}
                </button>
              </div>
              <p
                id={`${formId}-number-note`}
                aria-live="polite"
                className={cx('mt-2 text-xs', lookup.state === 'found' ? 'text-risk-low' : lookup.state === 'failed' ? 'text-beacon' : 'text-mist-300')}
              >
                {lookup.note || tr("Flights leaving in the next few hours, and 4 new lookups a day across all visitors (free data plan). For any other flight, set the day and time.")}
              </p>
            </div>
          )}
          <fieldset>
            <legend className="eyebrow mb-2">{tr('Flight day')}</legend>
            <div className="flex flex-wrap gap-2">
              {days.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => setDay(d.value)}
                  aria-pressed={pickedDay === d.value}
                  className={cx(
                    'min-h-10 rounded-full border px-4 text-sm font-medium transition duration-300',
                    pickedDay === d.value
                      ? 'border-mist-50 bg-mist-50 text-night-950'
                      : 'border-mist-50/20 text-mist-100 hover:border-mist-50/50',
                  )}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={`${formId}-time`} className="eyebrow mb-2 block">
              {tr('Flight time (IST)')}
            </label>
            <TimePicker
              id={`${formId}-time`}
              value={clock}
              onChange={setClock}
              hourColor={(hour) => {
                const [y, m, d] = pickedDay.split('-').map(Number)
                if (!y || !m || !d) return null
                const at = fromIst(y, m, d, hour).getTime()
                const h = hours.find((x) => Math.abs(x.time.getTime() - at) < 31 * 60_000)
                return h ? BAND_COLOR[riskBand(h.probability)] : null
              }}
              describedBy={`${formId}-time-help`}
            />
            <p id={`${formId}-time-help`} className="mt-2 text-xs text-mist-300">
              {trf('The forecast covers {from} to {to}.', { from: fmtIst(first.time), to: fmtIst(last.time) })}
            </p>
          </div>
          <Segmented
            label={tr('I am')}
            value={formDirection}
            onChange={setDirection}
            options={[
              { value: 'departure', label: tr('Departing') },
              { value: 'arrival', label: tr('Arriving') },
            ]}
          />
          <div className={cx('transition-opacity duration-500', formDirection === 'arrival' && 'opacity-40')}>
            <Segmented
              label={tr('Flight type')}
              value={formScope}
              onChange={setScope}
              options={[
                { value: 'domestic', label: tr('Domestic') },
                { value: 'international', label: tr('International') },
              ]}
            />
          </div>
            <div className={cx('transition-opacity duration-500', formDirection === 'arrival' && 'opacity-40')}>
              <div className="mb-1 flex items-baseline justify-between">
                <label htmlFor={`${formId}-travel`} className="eyebrow">
                  {tr('Drive to the airport')}
                </label>
                <output htmlFor={`${formId}-travel`} className="text-lg font-semibold">
                  {fmtDuration(formTravel)}
                </output>
              </div>
              <input
                id={`${formId}-travel`}
                type="range"
                min={5}
                max={300}
                step={5}
                value={formTravel}
                onChange={(event) => setTravel(Number(event.target.value))}
                className="range"
                style={{ '--fill': `${((formTravel - 5) / 295) * 100}%` } as React.CSSProperties}
                aria-valuetext={fmtDuration(formTravel)}
              />
              {formDirection === 'arrival' && (
                <p className="mt-2 text-xs text-mist-300">{tr('Flight type and drive apply to departures only.')}</p>
              )}
            </div>
          <button
            type="submit"
            disabled={!draft}
            className="inline-flex min-h-13 items-center justify-center gap-2 self-end rounded-full bg-mist-50 px-6 py-3.5 text-base font-semibold text-night-950 transition duration-300 hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <PlaneIcon width={18} height={18} />
            {checked && changed ? tr('Check again') : tr('Check my flight')}
          </button>
          {checked && changed && (
            <p className="-mt-3 text-xs text-mist-300 sm:col-span-2 sm:text-right">{tr('You changed the details: press the button to update the answer.')}</p>
          )}
        </form>
        </div>
      </Card>

      <div id="trip-answer" className="grid min-w-0 scroll-mt-24 gap-5" aria-live="polite">
        {result && !result.assessment.covered && <ErrorNote message={result.assessment.note} />}
        <AnimatePresence mode="popLayout">
          {covered && result && (
            <motion.div key={direction} className="grid min-w-0 gap-5 lg:grid-cols-2" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.45 }}>
              <Card tilt index={0} aria-labelledby="trip-result" className="lg:col-span-2">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="eyebrow">
                      {direction === 'departure' ? tr('Departure') : tr('Arrival')} · {covered.flightTime}
                    </p>
                    <h2 id="trip-result" className="display mt-2 text-3xl sm:text-4xl">
                      {BAND_ADVICE[covered.band]}
                    </h2>
                  </div>
                  <RiskPill band={covered.band} />
                </div>
                <div className="mt-6 flex flex-wrap items-end gap-x-10 gap-y-4">
                  <div>
                    <p className="eyebrow">{tr('Peak chance of dense fog')}</p>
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
                    {tr(fogConsequence(airport.code))}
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
                      label: tr('Your window'),
                    }}
                    showPeak={false}
                    animateIn={false}
                  />
                </div>
              </Card>

              {plan && (
                <Card tilt index={1} aria-labelledby="leave-heading">
                  <p className="eyebrow">{tr('Leave by')}</p>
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
                      <CalendarIcon width={16} height={16} /> {tr('Add reminder')}
                    </button>
                  </div>
                  <div className="mt-6">
                    <Breakdown
                      parts={[
                        { label: tr('Fog margin'), minutes: plan.breakdownMinutes.fogMargin, color: BAND_COLOR[covered.band] },
                        { label: tr('On the road'), minutes: plan.breakdownMinutes.travel, color: '#f3b27c' },
                        { label: tr('At the airport'), minutes: plan.breakdownMinutes.airportBuffer, color: '#cbc9c3' },
                      ]}
                    />
                  </div>
                  <p className="mt-4 text-xs text-mist-400">{plan.assumptions}</p>
                </Card>
              )}

              <Card index={2} aria-labelledby="safer-heading" className={cx(!plan && 'lg:col-span-2')}>
                <h2 id="safer-heading" className="text-xl font-semibold">
                  {tr('Lower-risk times nearby')}
                </h2>
                <p className="mt-1 text-sm text-mist-300">{tr('Spells of two hours or more under 10%, within 12 hours of your flight.')}</p>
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
                  <p className="mt-4 text-mist-200">{tr('No two-hour spell under 10% is forecast within 12 hours of this time.')}</p>
                )}
              </Card>

              {links && (
                <Card index={3} className="!p-0 lg:col-span-2">
                  <div className="grid md:grid-cols-[1.1fr_1fr]">
                    {/* Keep an eye on it: the one thing worth doing after a check. */}
                    <div className="flex flex-col gap-4 p-6">
                      <div className="flex items-start gap-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-runway/15 text-runway">
                          <BellIcon width={19} height={19} />
                        </span>
                        <div>
                          <h3 className="font-semibold text-mist-50">
                            {watching ? tr('Watching this flight') : tr('Get told if this changes')}
                          </h3>
                          <p className="mt-1 text-sm text-mist-300">
                            {tr('The forecast is renewed every 30 minutes. We alert you when the fog risk for this flight moves.')}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-pressed={watching}
                        onClick={toggleWatch}
                        className={cx(
                          'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition duration-300 active:scale-[0.98]',
                          watching
                            ? 'border border-mist-50/20 text-mist-100 hover:border-mist-50/40'
                            : 'bg-mist-50 text-night-950 hover:bg-white',
                        )}
                      >
                        {watching ? <CheckIcon width={16} height={16} /> : <BellIcon width={16} height={16} />}
                        {watching ? tr('Watching · tap to stop') : tr('Watch this flight')}
                      </button>
                      {watching && alerts !== null && (
                        <p
                          role="status"
                          className={cx('-mt-1 text-xs', alerts.on ? 'text-risk-low' : 'text-beacon')}
                        >
                          {alerts.on
                            ? tr('Alerts on, even with this page closed. A first notification was just sent.')
                            : trf('Alerts are off: {reason}.', { reason: tr(alerts.reason) })}
                        </p>
                      )}
                    </div>

                    {/* Tell someone. */}
                    <div className="flex flex-col gap-4 border-t border-mist-50/10 p-6 md:border-l md:border-t-0">
                      <p className="eyebrow inline-flex items-center gap-2">
                        <ShareIcon width={15} height={15} /> {tr('Send to someone')}
                      </p>
                      <div className="grid grid-cols-4 gap-2">
                        {[
                          { label: 'WhatsApp', href: links.whatsapp, icon: <ChatIcon width={18} height={18} />, external: true },
                          { label: 'SMS', href: links.sms, icon: <PhoneIcon width={18} height={18} />, external: false },
                          { label: 'Email', href: links.email, icon: <MailIcon width={18} height={18} />, external: false },
                        ].map((item) => (
                          <a
                            key={item.label}
                            href={item.href}
                            target={item.external ? '_blank' : undefined}
                            rel="noopener noreferrer"
                            className="flex flex-col items-center gap-1.5 rounded-2xl border border-mist-50/10 py-3 text-xs text-mist-100 transition duration-300 hover:border-mist-50/35 hover:bg-mist-50/5"
                          >
                            {item.icon}
                            {item.label}
                          </a>
                        ))}
                        <button
                          type="button"
                          onClick={() => void copy()}
                          className="flex flex-col items-center gap-1.5 rounded-2xl border border-mist-50/10 py-3 text-xs text-mist-100 transition duration-300 hover:border-mist-50/35 hover:bg-mist-50/5"
                        >
                          {copied ? <CheckIcon width={18} height={18} /> : <CopyIcon width={18} height={18} />}
                          {copied ? tr('Copied') : tr('Copy')}
                        </button>
                      </div>
                      <a
                        href={routeHref('assistant')}
                        className="group mt-auto inline-flex items-center gap-2 self-start text-sm text-mist-200 transition-colors hover:text-mist-50"
                      >
                        <ChatIcon width={16} height={16} /> {tr('Ask the assistant about it')}
                        <ArrowIcon width={14} height={14} className="transition-transform duration-300 group-hover:translate-x-1" />
                      </a>
                    </div>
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
