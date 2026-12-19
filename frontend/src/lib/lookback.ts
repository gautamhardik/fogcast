/** Scores a forecast issued about a day ago against what the airport then reported. */
import type { Observation } from './types'
import type { HourRisk } from './trip'

/** The alert level used across the app: a forecast "flags" an hour at 30% or more. */
export const FLAG_AT = 0.3

export interface Lookback {
  /** Forecast hours that have passed and have a report to compare with. */
  hours: HourRisk[]
  /** The hours among them when dense fog was reported. */
  fogHours: Date[]
  /** Fog hours the forecast had flagged. */
  caught: number
  /** Flagged hours that stayed clear. */
  falseAlarms: number
}

export function scoreLookback(forecast: HourRisk[], observations: Observation[], now: Date): Lookback {
  const reported = new Map<number, boolean>()
  for (const o of observations) {
    if (o.low_vis !== null) reported.set(new Date(o.time).getTime(), o.low_vis)
  }
  const hours = forecast.filter((h) => h.time.getTime() <= now.getTime() && reported.has(h.time.getTime()))
  const fog = hours.filter((h) => reported.get(h.time.getTime()) === true)
  return {
    hours,
    fogHours: fog.map((h) => h.time),
    caught: fog.filter((h) => h.probability >= FLAG_AT).length,
    falseAlarms: hours.filter((h) => h.probability >= FLAG_AT && reported.get(h.time.getTime()) === false).length,
  }
}
