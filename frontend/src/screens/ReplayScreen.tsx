import { lang, tr, trf } from '../lib/i18n'
import { AnimatePresence, motion, useInView, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { VisibilityChart } from '../components/charts/VisibilityChart'
import { cx } from '../components/cx'
import { PauseIcon, PlayIcon } from '../components/icons'
import { Roll, Words } from '../components/kinetic'
import { AnimatedNumber, Badge, Card, ErrorNote } from '../components/ui'
import trackRecord from '../data/trackRecord.json'
import { DEFAULT_AIRPORT } from '../lib/airports'
import { useAirport } from '../lib/forecastStore'
import { fetchReplayIndex, fetchReplayNight } from '../lib/api'
import { replayHours, scoreIssue } from '../lib/replay'
import { BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import { fmtIst, fmtIstClock, fmtIstDay } from '../lib/time'
import type { HourRisk } from '../lib/trip'
import type { ReplayNight } from '../lib/types'
import { setSceneFog, setSceneHours } from '../scene/store'

const SAMPLE = 'sample'

function nightLabel(name: string): string {
  if (name === SAMPLE) return 'Sample night'
  const date = new Date(`${name}T00:00:00+05:30`)
  return Number.isNaN(date.getTime()) ? name : `${fmtIstDay(date)} ${name.slice(0, 4)}`
}

/**
 * The hours as drawn: when a new forecast replaces the old one, every hour glides from its
 * old value to its new one, so the whole curve reshapes instead of jumping.
 */
function useGlide(target: HourRisk[], ms = 750): HourRisk[] {
  const reduced = useReducedMotion() ?? false
  const [shown, setShown] = useState(target)
  const latest = useRef(target)
  useEffect(() => {
    const from = new Map(latest.current.map((hour) => [hour.time.getTime(), hour.probability]))
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const t = reduced ? 1 : Math.min(1, (now - start) / ms)
      const eased = 1 - Math.pow(1 - t, 3)
      const next = target.map((hour) => {
        const before = from.get(hour.time.getTime()) ?? hour.probability
        return { time: hour.time, probability: before + (hour.probability - before) * eased }
      })
      latest.current = next
      setShown(next)
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, ms, reduced])
  return shown
}

const STEP_MS = 1100

/**
 * Nights that made the news, keyed by airport and night. The figures are the outlet's, for the
 * morning the night ends on.
 */
const IN_THE_NEWS: Record<string, { text: string; source: string; url: string }> = {
  'VIDP/2025-12-29': {
    text: tr('The morning after, 30 December 2025, fog at Delhi cancelled at least 118 flights, diverted 16 and delayed 130.'),
    source: 'Business Today',
    url: 'https://www.businesstoday.in/india/story/fog-disruptions-118-flights-cancelled-many-redirected-at-delhi-airport-508619-2025-12-30',
  },
}

function Replay() {
  const airport = useAirport()
  // The airport whose nights are playing: the selected one, or Delhi if it has none.
  const [source, setSource] = useState(DEFAULT_AIRPORT)
  const [nights, setNights] = useState<string[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ name: string; data: ReplayNight } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let live = true
    fetchReplayIndex(airport.code)
      .then(({ nights: all, station }) => {
        if (!live) return
        setSource(station)
        // The synthetic sample is only a stand-in until real nights are published.
        const real = all.filter((name) => name !== SAMPLE)
        const list = real.length > 0 ? real : all
        setNights(list)
        // Open on a night people remember, when this airport has one.
        setSelected(list.find((name) => IN_THE_NEWS[`${station}/${name}`]) ?? list[0] ?? null)
        if (list.length === 0) setError('No replay nights have been published yet.')
      })
      .catch(() => live && setError('Could not load the list of replay nights.'))
    return () => {
      live = false
    }
  }, [airport.code])

  useEffect(() => {
    if (!selected) return
    let live = true
    fetchReplayNight(selected, source)
      .then((data) => {
        if (!live) return
        if (!Array.isArray(data.issues) || data.issues.length === 0 || !Array.isArray(data.observations)) {
          setError('That replay file has no forecasts in it.')
          return
        }
        setError(null)
        setLoaded({ name: selected, data })
        setIndex(0)
      })
      .catch(() => live && setError('Could not load that night.'))
    return () => {
      live = false
    }
  }, [selected, source])

  const night = loaded && loaded.name === selected ? loaded.data : null
  const count = night?.issues.length ?? 0
  useEffect(() => {
    if (!playing || count === 0) return
    const id = setInterval(() => {
      setIndex((current) => {
        if (current >= count - 1) {
          setPlaying(false)
          return current
        }
        return current + 1
      })
    }, STEP_MS)
    return () => clearInterval(id)
  }, [playing, count])

  const hours = useMemo(() => (night ? replayHours(night, index) : []), [night, index])
  const previous = useMemo(() => (night && index > 0 ? replayHours(night, index - 1) : undefined), [night, index])
  const score = useMemo(() => (night ? scoreIssue(night, index) : null), [night, index])
  // The peak each forecast predicted, for the strip of bars above the slider.
  const peaks = useMemo(
    () => (night ? night.issues.map((_, i) => scoreIssue(night, i).peak?.probability ?? 0) : []),
    [night],
  )
  const drawn = useGlide(hours)

  // The replay starts by itself the first time it scrolls into view.
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { once: true, amount: 0.4 })
  const reduced = useReducedMotion() ?? false
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!inView || reduced || count < 2 || autoStarted.current) return
    autoStarted.current = true
    const id = setTimeout(() => setPlaying(true), 2200)
    return () => clearTimeout(id)
  }, [inView, reduced, count])
  const observed = useMemo(
    () =>
      (night?.observations ?? [])
        .map((o) => ({ time: new Date(o.time), visM: o.vis_m, low: o.low_vis === true }))
        .sort((a, b) => a.time.getTime() - b.time.getTime()),
    [night],
  )

  useEffect(() => {
    setSceneFog('replay', score?.peak ? score.peak.probability : null)
  }, [score])
  useEffect(() => {
    setSceneHours('replay', hours.length ? hours.map((h) => h.probability) : null)
  }, [hours])

  if (error && !night) return <ErrorNote message={error} />
  const firstObserved = observed[0]
  const lastObserved = observed[observed.length - 1]
  if (!night || !score || !firstObserved || !lastObserved || observed.length < 2) {
    return <div className="skeleton h-96 rounded-2xl" aria-busy="true" />
  }

  const issue = night.issues[index]
  const issued = new Date(issue?.issue_time ?? 0)
  const news = selected ? IN_THE_NEWS[`${source}/${selected}`] : undefined
  const domain: [Date, Date] = [firstObserved.time, lastObserved.time]
  const inDomain = drawn.filter((h) => h.time >= domain[0] && h.time <= domain[1])
  const points = observed.filter((o): o is typeof o & { visM: number } => typeof o.visM === 'number')
  const peakBand = score.peak ? riskBand(score.peak.probability) : 'low'

  const progress = count > 1 ? index / (count - 1) : 0
  const ring = 2 * Math.PI * 25
  return (
    <Card index={0} aria-labelledby="replay-heading">
      <div ref={root} className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">{tr('Replay')} · {source === airport.code ? airport.city : 'Delhi'} · {tr('forecast against reality')}</p>
          <h1 id="replay-heading" className="display mt-2 text-4xl leading-[1.05] sm:text-5xl">
            <Words text={tr('Watch a foggy night *unfold*')} delay={0.9} />
          </h1>
          <p className="mt-3 max-w-2xl text-mist-200">
            {tr('Step through the forecasts as they were issued. Pale bands mark the hours when dense fog was actually observed.')}
          </p>
          {news && (
            <p className="mt-3 max-w-2xl border-l-2 border-beacon/70 pl-3 text-sm text-mist-100">
              {news.text}{' '}
              <a className="underline decoration-mist-50/30 underline-offset-2 hover:decoration-mist-50" href={news.url} target="_blank" rel="noopener noreferrer">
                {news.source}
              </a>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selected === SAMPLE && <Badge tone="warn">Synthetic sample data</Badge>}
          {nights && nights.length > 1 && (
            <label className="glass-soft flex items-center gap-2 rounded-2xl px-3 text-sm">
              <span className="text-mist-300">{tr('Night')}</span>
              <select
                value={selected ?? ''}
                onChange={(event) => {
                  setPlaying(false)
                  setSelected(event.target.value)
                }}
                className="min-h-11 bg-transparent font-semibold text-mist-50 focus:outline-none"
              >
                {nights.map((name) => (
                  <option key={name} value={name} className="bg-night-800">
                    {nightLabel(name)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {[
          <>
            <p className="eyebrow">{tr('Issued')} · {fmtIstDay(issued)}</p>
            <p className="figure mono mt-1 flex items-baseline text-4xl leading-none text-mist-50">
              <Roll value={fmtIstClock(issued)} />
              <span className="ml-1.5 font-sans text-sm text-mist-300">IST</span>
            </p>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={score.leadHours ?? 'after'}
                className="mt-1 text-sm text-mist-300"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25 }}
              >
                {score.leadHours === null ? 'after the fog had set in' : `${score.leadHours} h before the fog set in`}
              </motion.p>
            </AnimatePresence>
          </>,
          <>
            <p className="eyebrow">{tr('Peak it predicted')}</p>
            <p
              className="figure mono mt-1 flex text-4xl leading-none transition-colors duration-700"
              style={{ color: BAND_COLOR[peakBand] }}
            >
              {score.peak ? <Roll value={fmtPercent(score.peak.probability)} /> : 'n/a'}
            </p>
            <p className="mt-1 text-sm text-mist-300">{tr('for the hours still ahead that night')}</p>
          </>,
          <>
            <p className="eyebrow">{tr('Fog hours flagged at 30%+')}</p>
            <p className="figure mono mt-1 flex items-baseline text-4xl leading-none text-mist-50">
              <Roll value={String(score.caught)} />
              <span className="ml-1.5 font-sans text-lg text-mist-300">of {score.fogHours}</span>
            </p>
            <p className="mt-1 text-sm text-mist-300">
              {score.falseAlarms === 0 ? tr('no false alarms') : lang === 'hi' ? trf('{n} flagged hours stayed clear', { n: score.falseAlarms }) : `${score.falseAlarms} flagged hour${score.falseAlarms === 1 ? '' : 's'} stayed clear`}
            </p>
          </>,
        ].map((tile, i) => (
          <motion.div
            key={i}
            className="glass-soft rounded-2xl p-4"
            initial={reduced ? false : { opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, delay: 1.05 + i * 0.1, ease: [0.22, 1, 0.36, 1] }}
          >
            {tile}
          </motion.div>
        ))}
      </div>

      <div className="mt-6">
        {inDomain.length > 1 ? (
          <RiskChart
            hours={inDomain}
            ghost={previous}
            domain={domain}
            fogHours={observed.filter((o) => o.low).map((o) => o.time)}
            marker={{ time: issued, label: 'ISSUED' }}
            label={`Forecast issued ${fmtIst(issued)} against observed fog`}
            height={300}
            animateIn={false}
          />
        ) : (
          <p className="py-10 text-center text-mist-300">{tr('This forecast does not cover the night.')}</p>
        )}
      </div>

      <div className="mt-4 flex items-center gap-5">
        <button
          type="button"
          onClick={() => {
            if (index >= count - 1) setIndex(0)
            setPlaying((value) => !value)
          }}
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full bg-mist-50 text-night-950 transition duration-500 hover:scale-105 active:scale-95"
        >
          {/* A ring round the button fills as the night goes by. */}
          <svg className="absolute -inset-1.5 -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
            <circle cx="28" cy="28" r="25" fill="none" stroke="rgb(245 242 235 / 0.18)" strokeWidth="1.5" />
            <circle
              cx="28"
              cy="28"
              r="25"
              fill="none"
              stroke="var(--color-runway)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={ring}
              strokeDashoffset={ring * (1 - progress)}
              style={{ transition: `stroke-dashoffset ${playing ? STEP_MS : 400}ms ${playing ? 'linear' : 'ease-out'}` }}
            />
          </svg>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={playing ? 'pause' : 'play'}
              className="grid place-items-center"
              initial={{ opacity: 0, scale: 0.6, rotate: -30 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.6, rotate: 30 }}
              transition={{ duration: 0.18 }}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </motion.span>
          </AnimatePresence>
        </button>
        <div className="min-w-0 flex-1">
          {/* One bar per forecast, as tall as the peak it predicted: how the call firmed up. */}
          <div className="flex h-10 items-end gap-1" aria-hidden="true">
            {peaks.map((peak, i) => (
              <button
                key={i}
                type="button"
                tabIndex={-1}
                onClick={() => {
                  setPlaying(false)
                  setIndex(i)
                }}
                className="group flex h-full flex-1 items-end"
              >
                <span
                  className={cx(
                    'w-full origin-bottom rounded-sm transition-all duration-500 ease-out group-hover:opacity-100',
                    i === index ? 'opacity-100' : i < index ? 'opacity-55' : 'opacity-25',
                  )}
                  style={{
                    height: `${Math.max(8, Math.min(100, peak * 170))}%`,
                    background: BAND_COLOR[riskBand(peak)],
                    transform: i === index ? 'scaleY(1.12)' : 'scaleY(1)',
                  }}
                />
              </button>
            ))}
          </div>
          <label htmlFor="replay-slider" className="sr-only">
            Forecast issue time
          </label>
          <input
            id="replay-slider"
            type="range"
            className={cx('range', playing && 'is-playing')}
            min={0}
            max={count - 1}
            step={1}
            value={index}
            onChange={(event) => {
              setPlaying(false)
              setIndex(Number(event.target.value))
            }}
            style={{ '--fill': `${progress * 100}%` } as React.CSSProperties}
            aria-valuetext={`Forecast ${index + 1} of ${count}, issued ${fmtIst(issued)}`}
          />
          {/* On a phone the three labels do not fit on one line: the count drops below. */}
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-mist-300">
            <span>{fmtIst(new Date(night.issues[0]?.issue_time ?? 0))}</span>
            <span className="order-last w-full text-center sm:order-none sm:w-auto">
              {trf('Forecast {n} of {count}', { n: index + 1, count })}
            </span>
            <span className="ml-auto text-right">{fmtIst(new Date(night.issues[count - 1]?.issue_time ?? 0))}</span>
          </div>
        </div>
      </div>

      {points.length > 1 && (
        <div className="mt-8">
          <h2 className="text-lg font-semibold">{tr('What was observed')}</h2>
          <p className="text-sm text-mist-300">{tr('Visibility reported at the airport that night.')}</p>
          <div className="mt-3">
            <VisibilityChart points={points} domain={domain} cursor={issued} label="Observed visibility during the replayed night" height={170} />
          </div>
        </div>
      )}
    </Card>
  )
}

const LEAD_LABEL: Record<string, string> = {
  '1-6h': tr('1–6 h ahead'),
  '7-12h': tr('7–12 h ahead'),
  '13-24h': tr('13–24 h ahead'),
  '25-48h': tr('25–48 h ahead'),
}

const METHODS = [
  { key: 'model', label: 'Fogcast', color: '#f3b27c' },
  { key: 'climatology', label: tr('Typical for the date and hour'), color: '#8f9bd6' },
  { key: 'persistence', label: tr('Assume it stays as it is now'), color: '#56619c' },
] as const

type StationRecord = Omit<typeof trackRecord, 'stations'> & { city?: string }

function TrackRecord() {
  const reduced = useReducedMotion() ?? false
  const airport = useAirport()
  // Airports served by the shared model have their own record; anything else falls back to
  // the single-airport Delhi report.
  const others = (trackRecord as { stations?: Record<string, StationRecord> }).stations ?? {}
  const record: StationRecord = others[airport.code] ?? trackRecord
  const city = others[airport.code] ? airport.city : 'Delhi'
  const leads = record.leads.filter((lead) => lead.bucket in LEAD_LABEL)
  const overall = record.leads.find((lead) => lead.bucket === '1-48h')
  const { pod, far } = record.alert
  const size = 220
  const pad = 30
  const scale = (value: number) => pad + value * (size - 2 * pad)

  return (
    <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
      <Card index={1} aria-labelledby="skill-heading">
        <p className="eyebrow">{tr('Track record')} · {city} · {tr('winters')} {record.testSeasons.join(lang === 'hi' ? ', ' : ' and ')}</p>
        <h2 id="skill-heading" className="display mt-2 text-3xl sm:text-4xl">
          <Words text={tr('Better than the two obvious guesses, *at every range*')} />
        </h2>
        <p className="mt-3 text-mist-200">
          {trf(
            'Scored on two winters the model never saw, using weather forecasts as they were issued at the time. The score (PR-AUC) measures how well a method picks out the foggy hours: 1.0 is perfect, and guessing at random scores about {base}, the share of hours that had dense fog.',
            { base: overall ? overall.baseRate.toFixed(2) : '0.08' },
          )}
        </p>
        <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-mist-200">
          {METHODS.map((method) => (
            <li key={method.key} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-xl" style={{ background: method.color }} />
              {method.label}
            </li>
          ))}
        </ul>
        <div className="mt-5 grid gap-5">
          {leads.map((lead, row) => (
            <div key={lead.bucket} role="group" aria-label={`${LEAD_LABEL[lead.bucket]}: Fogcast ${lead.prAuc.model.toFixed(2)}, typical for the date ${lead.prAuc.climatology.toFixed(2)}, assume no change ${lead.prAuc.persistence.toFixed(2)}`}>
              <p className="mb-1.5 text-sm font-semibold text-mist-100">{LEAD_LABEL[lead.bucket]}</p>
              <div className="grid gap-1.5">
                {METHODS.map((method, i) => {
                  const value = lead.prAuc[method.key]
                  return (
                    <div key={method.key} className="flex items-center gap-3">
                      <div className="h-3 flex-1 overflow-hidden rounded-xl bg-white/[0.07]">
                        <motion.div
                          className="h-full rounded-xl"
                          style={{ background: method.color }}
                          initial={reduced ? false : { width: 0 }}
                          whileInView={{ width: `${value * 100}%` }}
                          viewport={{ once: true, margin: '-40px' }}
                          transition={{ duration: 1.1, delay: row * 0.08 + i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                        />
                      </div>
                      <span className={method.key === 'model' ? 'mono w-10 text-right text-sm font-semibold text-mist-50' : 'mono w-10 text-right text-sm text-mist-300'}>
                        {value.toFixed(2)}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-5 text-xs text-mist-400">
          {trf('Model {version}. Source: ml/reports in the project repository.', { version: record.modelVersion })}
        </p>
      </Card>

      <div className="grid gap-5">
        <Card tilt index={2} aria-labelledby="alert-heading">
          <p className="eyebrow">{tr('When it says 30% or more · 13–24 h ahead')}</p>
          <h2 id="alert-heading" className="sr-only">
            {tr('Alert quality')}
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-4">
            <div>
              <p className="figure text-6xl leading-none text-risk-low">
                <AnimatedNumber value={pod * 100} />
                <span className="text-[0.45em]">%</span>
              </p>
              <p className="mt-2 text-sm text-mist-200">{tr('of dense-fog hours were flagged in advance')}</p>
            </div>
            <div>
              <p className="figure text-6xl leading-none text-beacon">
                <AnimatedNumber value={far * 100} />
                <span className="text-[0.45em]">%</span>
              </p>
              <p className="mt-2 text-sm text-mist-200">{tr('of flagged hours turned out clear')}</p>
            </div>
          </div>
          <p className="mt-4 text-sm text-mist-300">
            {trf(
              'At this level the forecast catches about {caught}% of dense-fog hours 13–24 h ahead, and about {right}% of its high-risk warnings turn out foggy. Treat a warning as a reason to plan extra time, not as a certainty.',
              { caught: Math.round(pod * 100), right: Math.round((1 - far) * 100) },
            )}
          </p>
        </Card>

        <Card index={3} aria-labelledby="reliability-heading">
          <h2 id="reliability-heading" className="text-lg font-semibold">
            {tr('Do the percentages mean what they say?')}
          </h2>
          <p className="mt-1 text-sm text-mist-300">
            {tr('Each dot compares what was forecast with how often fog followed. On the line is perfect.')}
          </p>
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className="mx-auto mt-3 w-full max-w-[280px]"
            role="img"
            aria-label={`Reliability: ${record.reliability
              .filter((bin) => bin.hours >= 500)
              .map((bin) => `forecast ${Math.round(bin.predicted * 100)}%, observed ${Math.round(bin.observed * 100)}%`)
              .join('; ')}`}
          >
            {[0, 0.5, 1].map((tick) => (
              <g key={tick}>
                <line x1={scale(0)} x2={scale(1)} y1={size - scale(tick)} y2={size - scale(tick)} stroke="#fff" strokeOpacity="0.08" />
                <text x={scale(0) - 6} y={size - scale(tick)} dy="0.32em" textAnchor="end" className="fill-mist-300 text-[9px]">
                  {tick * 100}%
                </text>
                <text x={scale(tick)} y={size - pad + 14} textAnchor="middle" className="fill-mist-300 text-[9px]">
                  {tick * 100}%
                </text>
              </g>
            ))}
            <line x1={scale(0)} y1={size - scale(0)} x2={scale(1)} y2={size - scale(1)} stroke="#fff" strokeOpacity="0.35" strokeDasharray="3 5" />
            {record.reliability
              .filter((bin) => bin.hours >= 500)
              .map((bin, i) => (
                <motion.circle
                  key={bin.predicted}
                  cx={scale(bin.predicted)}
                  cy={size - scale(bin.observed)}
                  r="5"
                  fill="#f3b27c"
                  stroke="#080b1e"
                  strokeWidth="1.5"
                  initial={reduced ? false : { opacity: 0, scale: 0 }}
                  whileInView={{ opacity: 1, scale: 1 }}
                  viewport={{ once: true }}
                  transition={{ delay: 0.08 * i, type: 'spring', stiffness: 300, damping: 18 }}
                />
              ))}
            <text x={size / 2} y={size - 2} textAnchor="middle" className="fill-mist-300 text-[9px]">
              forecast chance
            </text>
          </svg>
        </Card>
      </div>
    </div>
  )
}

export default function ReplayScreen() {
  const airport = useAirport()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Replay key={airport.code} />
      <TrackRecord />
    </div>
  )
}
