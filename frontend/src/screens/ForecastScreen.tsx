import { useEffect, useMemo, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { VisibilityChart } from '../components/charts/VisibilityChart'
import { ArrowIcon, TableIcon } from '../components/icons'
import { Roll, WordBand, Words } from '../components/kinetic'
import { Card, ErrorNote, linkButtonClass } from '../components/ui'
import { useNow } from '../hooks/useNow'
import { FogBelt } from '../components/FogBelt'
import { forecastAgeMinutes, STALE_AFTER_MIN, useForecast } from '../lib/forecastStore'
import { BAND_COLOR, BAND_LABEL, fmtPercent, LOW_VIS_M, riskBand } from '../lib/risk'
import { fmtIst, fmtIstClock, fmtIstDay, relativeIstDay } from '../lib/time'
import { saferWindows, type HourRisk } from '../lib/trip'
import { ForecastHero } from './ForecastHero'
import { setSceneActiveHour, setSceneFog, setSceneHours } from '../scene/store'

function headline(peak: HourRisk, now: Date): string {
  const band = riskBand(peak.probability)
  const when = `${relativeIstDay(peak.time, now)} around ${fmtIstClock(peak.time)}`
  if (band === 'high') return `Dense fog is likely ${when}`
  if (band === 'moderate') return `Dense fog is possible ${when}`
  return 'Dense fog is unlikely in the next 48 hours'
}

function Loading() {
  return (
    <div className="grid gap-5" aria-busy="true" aria-label="Loading the forecast">
      <div className="skeleton h-64 rounded-2xl" />
      <div className="skeleton h-80 rounded-2xl" />
    </div>
  )
}

export function ForecastScreen() {
  const { airport, forecast, hours, observations, loading, error, reload } = useForecast()
  const now = useNow()
  const [showTable, setShowTable] = useState(false)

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

      <ForecastHero
        headline={headline(peak, now)}
        peak={peak}
        band={band}
        hours={hours}
        now={now}
        issued={new Date(forecast.issue_time)}
        ageMinutes={age}
        stale={stale}
        degraded={forecast.inputs?.degraded === true}
      />

      <WordBand
        className="-mx-5 my-10 sm:-mx-8"
        words={['Forty-eight hours', 'hour by hour', airport.city, 'before you fly']}
      />

      <FogBelt index={1} />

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
          <p className="figure mt-2 text-5xl" style={{ color: BAND_COLOR[riskBand(next6Peak.probability)] }}>
            {fmtPercent(next6Peak.probability)}
          </p>
          <p className="mt-1 text-sm text-mist-300">highest chance, at {fmtIstClock(next6Peak.time)}</p>
        </Card>
        <Card tilt index={3} className="!p-5">
          <p className="eyebrow">High-risk hours</p>
          <p className="figure mt-2 text-5xl text-mist-50">
            <Roll value={String(highHours)} />
            <span className="ml-1 text-xl text-mist-300">of {hours.length}</span>
          </p>
          <p className="mt-1 text-sm text-mist-300">hours at 30% or more</p>
        </Card>
        <Card tilt index={4} className="!p-5">
          <p className="eyebrow">Longest clear spell</p>
          {clear ? (
            <>
              <p className="figure mt-2 text-3xl text-risk-low">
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
              <VisibilityChart points={points} label={`Observed visibility at ${airport.city} airport over the past 48 hours`} />
            ) : (
              <p className="text-mist-300">No observations are available yet.</p>
            )}
          </div>
        </Card>
        <Card tilt index={6} className="flex flex-col justify-between">
          <div>
            <p className="eyebrow">Flying soon?</p>
            <h2 className="display mt-2 text-3xl"><Words text="Check your flight and get a *leave-by time*" /></h2>
            <p className="mt-3 text-mist-200">
              Enter your flight time to see the risk around it and when to set off.
            </p>
          </div>
          <a href="#/trip" className="mt-6 inline-flex min-h-12 items-center justify-center gap-2 self-start rounded-full bg-mist-50 px-6 text-sm font-medium text-night-950 transition duration-500 hover:bg-white">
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
