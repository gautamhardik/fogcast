import { tr } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { useNow } from '../hooks/useNow'
import { api } from '../lib/api'
import { useForecast } from '../lib/forecastStore'
import { FLAG_AT, scoreLookback } from '../lib/lookback'
import { fmtIst } from '../lib/time'
import { hoursFromItem } from '../lib/trip'
import type { Forecast } from '../lib/types'
import { RiskChart } from './charts/RiskChart'
import { Card } from './ui'

/** Too few checked hours say nothing about a forecast, so the card waits for these. */
const MIN_HOURS = 6

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The forecast from about a day ago against what the airport reported since: the same check
 * the replay makes for last winter, for the day that has just passed.
 */
export function LookbackCard({ index = 0 }: { index?: number }) {
  const { airport, observations } = useForecast()
  const now = useNow()
  const [past, setPast] = useState<{ code: string; forecast: Forecast } | null>(null)

  useEffect(() => {
    let live = true
    api
      .lookback(airport.code)
      .then((forecast) => live && setPast({ code: airport.code, forecast }))
      .catch(() => live && setPast(null))
    return () => {
      live = false
    }
  }, [airport.code])

  const forecast = past?.code === airport.code ? past.forecast : null
  const result = useMemo(
    () => (forecast ? scoreLookback(hoursFromItem(forecast), observations, now) : null),
    [forecast, observations, now],
  )
  if (!forecast || !result || result.hours.length < MIN_HOURS) return null

  const fog = result.fogHours.length
  const flag = `${Math.round(FLAG_AT * 100)}%`
  const verdict =
    fog > 0
      ? `Dense fog was reported for ${plural(fog, 'hour')}. This forecast had ${result.caught} of them at ${flag} or more` +
        (result.falseAlarms ? `, and ${plural(result.falseAlarms, 'flagged hour')} stayed clear.` : '.')
      : result.falseAlarms
        ? `No dense fog was reported. This forecast had ${plural(result.falseAlarms, 'hour')} at ${flag} or more.`
        : `No dense fog was reported, and this forecast kept every hour under ${flag}.`

  return (
    <Card index={index} aria-labelledby="lookback-heading">
      <p className="eyebrow">{tr('Checked against reality')}</p>
      <h2 id="lookback-heading" className="mt-1 text-xl font-semibold">
        The last {result.hours.length} hours: forecast and what happened
      </h2>
      <p className="mt-1 text-sm text-mist-300">
        Issued {fmtIst(new Date(forecast.issue_time))}. {verdict} Pale bands mark hours of dense fog.
      </p>
      <div className="mt-4">
        <RiskChart
          hours={result.hours}
          fogHours={result.fogHours}
          label={`Forecast issued ${fmtIst(new Date(forecast.issue_time))} against the fog reported at ${airport.city} airport since`}
          height={240}
          showPeak={false}
          animateIn={false}
        />
      </div>
    </Card>
  )
}
