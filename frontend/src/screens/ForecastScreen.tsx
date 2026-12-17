import { motion, useReducedMotion, useScroll, useTransform, type Variants } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { VisibilityChart } from '../components/charts/VisibilityChart'
import { AlertIcon, ArrowIcon, ClockIcon, TableIcon } from '../components/icons'
import { HourTicker, Reveal } from '../components/kinetic'
import { AnimatedNumber, Badge, Card, ErrorNote, linkButtonClass, RiskPill } from '../components/ui'
import { useNow } from '../hooks/useNow'
import { forecastAgeMinutes, STALE_AFTER_MIN, useForecast } from '../lib/forecastStore'
import { BAND_ADVICE, BAND_COLOR, BAND_LABEL, fmtPercent, LOW_VIS_M, riskBand } from '../lib/risk'
import { fmtAge, fmtIst, fmtIstClock, fmtIstDay, relativeIstDay } from '../lib/time'
import { saferWindows, type HourRisk } from '../lib/trip'
import { setSceneActiveHour, setSceneFog, setSceneHours } from '../scene/store'

function headline(peak: HourRisk, now: Date): string {
  const band = riskBand(peak.probability)
  const when = `${relativeIstDay(peak.time, now)} around ${fmtIstClock(peak.time)}`
  if (band === 'high') return `Dense fog is likely ${when}`
  if (band === 'moderate') return `Dense fog is possible ${when}`
  return 'Dense fog is unlikely in the next 48 hours'
}

const rise: Variants = {
  hidden: { opacity: 0, y: 34, filter: 'blur(18px)' },
  show: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 1, ease: [0.22, 1, 0.36, 1] } },
}

function Loading() {
  return (
    <div className="grid gap-5" aria-busy="true" aria-label="Loading the forecast">
      <div className="skeleton h-64 rounded-3xl" />
      <div className="skeleton h-80 rounded-3xl" />
    </div>
  )
}

export function ForecastScreen() {
  const { forecast, hours, observations, loading, error, reload } = useForecast()
  const now = useNow()
  const [showTable, setShowTable] = useState(false)
  const reduced = useReducedMotion() ?? false

  const peak = useMemo(
    () => (hours.length ? hours.reduce((b, h) => (h.probability > b.probability ? h : b)) : null),
    [hours],
  )
  useEffect(() => {
    if (peak) setSceneFog(peak.probability)
  }, [peak])
  useEffect(() => {
    setSceneHours(hours.map((h) => h.probability))
    return () => setSceneActiveHour(null)
  }, [hours])

  // The hero recedes into the fog as the flight down the runway begins.
  const { scrollY } = useScroll()
  const heroOpacity = useTransform(scrollY, [0, 520], [1, 0])
  const heroY = useTransform(scrollY, [0, 520], [0, -90])
  const heroScale = useTransform(scrollY, [0, 520], [1, 0.94])

  const points = useMemo(
    () =>
      observations
        .filter((o) => typeof o.vis_m === 'number')
        .map((o) => ({ time: new Date(o.time), visM: o.vis_m as number }))
        .sort((a, b) => a.time.getTime() - b.time.getTime()),
    [observations],
  )

  if (loading && !forecast) return <Loading />
  if (!forecast || !peak) {
    return <ErrorNote message={error ?? 'No forecast is available right now.'} onRetry={reload} />
  }

  const band = riskBand(peak.probability)
  const age = forecastAgeMinutes(forecast, now)
  const stale = forecast.stale || age > STALE_AFTER_MIN
  const next6 = hours.slice(0, 6)
  const next6Peak = next6.reduce((b, h) => (h.probability > b.probability ? h : b), next6[0] ?? peak)
  const highHours = hours.filter((h) => riskBand(h.probability) === 'high').length
  const clear = saferWindows(hours, peak.time, 48).sort(
    (a, b) => b.end.getTime() - b.start.getTime() - (a.end.getTime() - a.start.getTime()),
  )[0]
  const latest = points[points.length - 1]

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {error && <ErrorNote message={`Showing the last forecast received. ${error}`} onRetry={reload} />}

      {/* The hero sits directly on the scene: the runway and its fog are the illustration. */}
      <motion.section
        aria-labelledby="forecast-heading"
        className="relative flex min-h-[calc(100svh-11rem)] min-w-0 flex-col justify-between gap-8 pb-4 pt-2 md:min-h-[calc(100svh-7rem)]"
        style={reduced ? undefined : { opacity: heroOpacity, y: heroY, scale: heroScale }}
      >
        <div className="max-w-5xl [text-shadow:0_2px_40px_rgb(3_7_14/0.9)]">
          <motion.p variants={rise} initial={reduced ? false : 'hidden'} animate="show" className="eyebrow flex items-center gap-3">
            <span className="h-px w-10 bg-mist-300/60" />
            Next 48 hours · Delhi airport
          </motion.p>
          <Reveal
            as="h1"
            id="forecast-heading"
            text={headline(peak, now)}
            delay={0.25}
            className="display mt-4 block text-[2.9rem] leading-[0.98] [filter:drop-shadow(0_4px_30px_rgb(3_7_14/0.85))] [text-shadow:none] sm:text-7xl lg:text-[6.5rem]"
          />
          <motion.p
            variants={rise}
            initial={reduced ? false : 'hidden'}
            animate="show"
            transition={{ delay: 0.9 }}
            className="mt-6 max-w-xl text-lg text-mist-100 sm:text-xl"
          >
            {BAND_ADVICE[band]}
          </motion.p>
          <motion.div
            variants={rise}
            initial={reduced ? false : 'hidden'}
            animate="show"
            transition={{ delay: 1.05 }}
            className="mt-6 flex flex-wrap items-center gap-2"
          >
            <RiskPill band={band} />
            <Badge>
              <ClockIcon width={14} height={14} />
              Updated {fmtAge(age)}
            </Badge>
            {stale && (
              <Badge tone="warn">
                <AlertIcon width={14} height={14} />
                Stale: no update for over {STALE_AFTER_MIN} min
              </Badge>
            )}
            {forecast.inputs?.degraded && (
              <Badge tone="warn">
                <AlertIcon width={14} height={14} />
                Airport reports are delayed, so accuracy is reduced
              </Badge>
            )}
          </motion.div>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <motion.div
              initial={reduced ? false : { opacity: 0, scale: 0.7, filter: 'blur(30px)' }}
              animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
              transition={{ duration: 1.6, delay: 0.7, ease: [0.19, 1, 0.22, 1] }}
              style={{ transformOrigin: 'left bottom' }}
            >
              <p className="eyebrow">Peak risk · {fmtIst(peak.time)}</p>
              <p
                className="display figure text-[7.5rem] leading-[0.85] sm:text-[13rem] lg:text-[16rem]"
                style={{ '--figure': BAND_COLOR[band] } as React.CSSProperties}
              >
                <AnimatedNumber value={peak.probability * 100} />
                <span className="text-[0.36em]">%</span>
              </p>
            </motion.div>
            <motion.div
              variants={rise}
              initial={reduced ? false : 'hidden'}
              animate="show"
              transition={{ delay: 1.5 }}
              className="max-w-[17rem] pb-3 text-sm text-mist-200 [text-shadow:0_2px_20px_rgb(3_7_14/0.9)]"
            >
              <p>
                Each pair of runway lights is one hour ahead, coloured by its fog risk. Scroll to
                fly the approach.
              </p>
              <ul className="mt-3 flex gap-4 text-xs font-semibold">
                {(['low', 'moderate', 'high'] as const).map((key) => (
                  <li key={key} className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[key], boxShadow: `0 0 10px ${BAND_COLOR[key]}` }} />
                    {BAND_LABEL[key]}
                  </li>
                ))}
              </ul>
              <a href="#timeline-heading" className="mt-4 inline-flex items-center gap-2 font-semibold text-mist-50">
                <span className="grid h-9 w-9 animate-bob place-items-center rounded-full border border-white/30">
                  <ArrowIcon width={16} height={16} className="rotate-90" />
                </span>
                Hour by hour
              </a>
            </motion.div>
          </div>
          <motion.div
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1.7, duration: 1.2 }}
          >
            <HourTicker hours={hours} className="mt-6" />
          </motion.div>
        </div>
      </motion.section>

      <Card index={1} aria-labelledby="timeline-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="timeline-heading" className="scroll-mt-6 text-xl font-semibold">
              Hour by hour
            </h2>
            <p className="mt-1 text-sm text-mist-300">
              Chance of visibility under {LOW_VIS_M} m. Low is under 10%, high is 30% or more.
            </p>
          </div>
          <button type="button" className={linkButtonClass} aria-expanded={showTable} aria-controls="forecast-table" onClick={() => setShowTable((v) => !v)}>
            <TableIcon width={16} height={16} />
            {showTable ? 'Hide table' : 'Show as table'}
          </button>
        </div>
        <div className="mt-4">
          <RiskChart hours={hours} label="Fog risk for the next 48 hours" height={320} marker={{ time: now, label: 'NOW' }} onActiveChange={setSceneActiveHour} />
        </div>
        {showTable && (
          <div id="forecast-table" className="mt-4 max-h-80 overflow-auto rounded-2xl border border-white/10">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Hourly fog risk for the next 48 hours, times in IST</caption>
              <thead className="sticky top-0 bg-night-800 text-mist-200">
                <tr>
                  <th scope="col" className="px-4 py-2 font-semibold">Time (IST)</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Chance of dense fog</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Risk</th>
                </tr>
              </thead>
              <tbody>
                {hours.map((h) => (
                  <tr key={h.time.getTime()} className="border-t border-white/5">
                    <th scope="row" className="px-4 py-2 font-normal text-mist-100">{fmtIst(h.time)}</th>
                    <td className="px-4 py-2">{fmtPercent(h.probability)}</td>
                    <td className="px-4 py-2" style={{ color: BAND_COLOR[riskBand(h.probability)] }}>
                      {BAND_LABEL[riskBand(h.probability)]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-5 md:grid-cols-3">
        <Card tilt index={2} className="!p-5">
          <p className="eyebrow">Next 6 hours</p>
          <p className="display mt-2 text-5xl" style={{ color: BAND_COLOR[riskBand(next6Peak.probability)] }}>
            {fmtPercent(next6Peak.probability)}
          </p>
          <p className="mt-1 text-sm text-mist-300">highest chance, at {fmtIstClock(next6Peak.time)}</p>
        </Card>
        <Card tilt index={3} className="!p-5">
          <p className="eyebrow">High-risk hours</p>
          <p className="display mt-2 text-5xl text-mist-50">
            <AnimatedNumber value={highHours} />
            <span className="ml-1 text-xl text-mist-300">of {hours.length}</span>
          </p>
          <p className="mt-1 text-sm text-mist-300">hours at 30% or more</p>
        </Card>
        <Card tilt index={4} className="!p-5">
          <p className="eyebrow">Longest clear spell</p>
          {clear ? (
            <>
              <p className="display mt-2 text-3xl text-risk-low">
                {fmtIstClock(clear.start)} – {fmtIstClock(clear.end)}
              </p>
              <p className="mt-1 text-sm text-mist-300">
                {fmtIstDay(clear.start)}
                {fmtIstDay(clear.start) !== fmtIstDay(clear.end) && ` to ${fmtIstDay(clear.end)}`}, under 10% throughout
              </p>
            </>
          ) : (
            <p className="mt-3 text-mist-200">No spell of two hours or more stays under 10%.</p>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card index={5} aria-labelledby="observed-heading">
          <h2 id="observed-heading" className="text-xl font-semibold">
            What the airport reported
          </h2>
          <p className="mt-1 text-sm text-mist-300">
            Observed visibility over the past 48 hours
            {latest && `; latest ${latest.visM >= 1000 ? `${(latest.visM / 1000).toFixed(1)} km` : `${latest.visM} m`} at ${fmtIstClock(latest.time)}`}.
          </p>
          <div className="mt-4">
            {points.length > 1 ? (
              <VisibilityChart points={points} label="Observed visibility at Delhi airport over the past 48 hours" />
            ) : (
              <p className="text-mist-300">No observations are available yet.</p>
            )}
          </div>
        </Card>
        <Card tilt index={6} className="flex flex-col justify-between">
          <div>
            <p className="eyebrow">Flying soon?</p>
            <h2 className="display mt-2 text-3xl">Check your flight and get a leave-by time</h2>
            <p className="mt-3 text-mist-200">
              Enter your flight time to see the risk around it and when to set off.
            </p>
          </div>
          <a href="#/trip" className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-2xl bg-mist-50 px-5 text-sm font-semibold text-night-950 shadow-[0_0_30px_rgb(139_216_255/0.25)] transition duration-300 hover:shadow-[0_0_44px_rgb(139_216_255/0.55)]">
            Check a trip <ArrowIcon width={16} height={16} />
          </a>
          <p className="mt-6 text-xs text-mist-400">
            Forecast issued {fmtIst(new Date(forecast.issue_time))} · model {forecast.model_version}
          </p>
        </Card>
      </div>
    </div>
  )
}
