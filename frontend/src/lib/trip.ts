/**
 * Deterministic trip-planning logic, ported from backend/agent/logic.py so the no-sign-in trip
 * check gives the same answers as the trip agent's tools. Inputs and outputs that people see
 * are in IST; forecast times are UTC instants.
 */
import { fmtIst, fmtIstShort, HOUR_MS, istIso, MINUTE_MS } from './time'
import { LOW_MAX, riskBand, round2, type RiskBand } from './risk'
import type { ForecastHour } from './types'

/** Typical airline guidance for reaching the airport. */
export const AIRPORT_BUFFER_MIN = { domestic: 120, international: 180 } as const
/** Heuristic extra road time when fog is likely (slower driving, possible diversions). */
export const FOG_ROAD_BUFFER_MIN: Record<RiskBand, number> = { low: 0, moderate: 20, high: 45 }

export type Direction = 'departure' | 'arrival'

export interface HourRisk {
  time: Date
  probability: number
}

/** Hourly probabilities from a published forecast, sorted by time; missing values are skipped. */
export function hoursFromItem(item: { hours?: ForecastHour[] }): HourRisk[] {
  const out: HourRisk[] = []
  for (const hour of item.hours ?? []) {
    if (hour.p_low_vis === null || hour.p_low_vis === undefined) continue
    const time = new Date(hour.target_time)
    if (Number.isNaN(time.getTime())) continue
    out.push({ time, probability: Number(hour.p_low_vis) })
  }
  return out.sort((a, b) => a.time.getTime() - b.time.getTime())
}

export function windowHours(hours: HourRisk[], start: Date, end: Date): HourRisk[] {
  const from = start.getTime()
  const to = end.getTime()
  return hours.filter((h) => h.time.getTime() >= from && h.time.getTime() <= to)
}

export function coverage(hours: HourRisk[]): [Date, Date] | null {
  const first = hours[0]
  const last = hours[hours.length - 1]
  return first && last ? [first.time, last.time] : null
}

export function coverageNote(hours: HourRisk[]): string {
  const span = coverage(hours)
  if (span === null) return 'No forecast is available right now.'
  return `That time is outside the current forecast, which covers ${fmtIst(span[0])} to ${fmtIst(span[1])}.`
}

function peakOf(rows: HourRisk[]): HourRisk {
  // First maximum wins, as Python's max() does.
  return rows.reduce((best, h) => (h.probability > best.probability ? h : best))
}

export interface NotCovered {
  covered: false
  note: string
}

export interface Outlook {
  covered: true
  from: string
  to: string
  peakProbability: number
  peakBand: RiskBand
  peakTime: string
  hours: { time: string; p: number; band: RiskBand }[]
}

/** Hour-by-hour risk in a window, with the peak hour. */
export function outlook(hours: HourRisk[], start: Date, end: Date): Outlook | NotCovered {
  const rows = windowHours(hours, start, end)
  const first = rows[0]
  const last = rows[rows.length - 1]
  if (!first || !last) return { covered: false, note: coverageNote(hours) }
  const peak = peakOf(rows)
  return {
    covered: true,
    from: fmtIst(first.time),
    to: fmtIst(last.time),
    peakProbability: round2(peak.probability),
    peakBand: riskBand(peak.probability),
    peakTime: fmtIst(peak.time),
    hours: rows.map((h) => ({
      time: fmtIstShort(h.time),
      p: round2(h.probability),
      band: riskBand(h.probability),
    })),
  }
}

export interface Assessment {
  covered: true
  flightTime: string
  direction: Direction
  window: string
  peakProbability: number
  band: RiskBand
  peakTime: string
  /** The hours inside the window, for display. */
  rows: HourRisk[]
  peak: HourRisk
}

/**
 * Fog risk around a flight. Departures: 3 h before to 1 h after (road, boarding, take-off).
 * Arrivals: 1 h either side (approach and landing).
 */
export function assess(hours: HourRisk[], when: Date, direction: Direction): Assessment | NotCovered {
  if (direction !== 'departure' && direction !== 'arrival') {
    throw new Error("direction must be 'departure' or 'arrival'")
  }
  const before = direction === 'arrival' ? HOUR_MS : 3 * HOUR_MS
  const after = HOUR_MS
  const rows = windowHours(
    hours,
    new Date(when.getTime() - before),
    new Date(when.getTime() + after),
  )
  const first = rows[0]
  const last = rows[rows.length - 1]
  if (!first || !last) return { covered: false, note: coverageNote(hours) }
  const peak = peakOf(rows)
  return {
    covered: true,
    flightTime: fmtIst(when),
    direction,
    window: `${fmtIst(first.time)} to ${fmtIst(last.time)}`,
    peakProbability: round2(peak.probability),
    band: riskBand(peak.probability),
    peakTime: fmtIst(peak.time),
    rows,
    peak,
  }
}

export interface SaferWindow {
  from: string
  to: string
  maxProbability: number
  start: Date
  end: Date
}

/** Contiguous runs of low-risk hours (p < 0.10) near a time, at least `minLenH` long. */
export function saferWindows(
  hours: HourRisk[],
  around: Date,
  hoursEachSide = 12,
  minLenH = 2,
): SaferWindow[] {
  const rows = windowHours(
    hours,
    new Date(around.getTime() - hoursEachSide * HOUR_MS),
    new Date(around.getTime() + hoursEachSide * HOUR_MS),
  )
  const runs: HourRisk[][] = []
  let current: HourRisk[] = []
  for (const h of rows) {
    const previous = current[current.length - 1]
    const contiguous =
      previous !== undefined && h.time.getTime() - previous.time.getTime() === HOUR_MS
    if (h.probability < LOW_MAX && (current.length === 0 || contiguous)) {
      current.push(h)
      continue
    }
    if (current.length >= minLenH) runs.push(current)
    current = h.probability < LOW_MAX ? [h] : []
  }
  if (current.length >= minLenH) runs.push(current)
  return runs.map((run) => {
    const start = (run[0] as HourRisk).time
    const end = (run[run.length - 1] as HourRisk).time
    return {
      from: fmtIst(start),
      to: fmtIst(end),
      maxProbability: round2(Math.max(...run.map((h) => h.probability))),
      start,
      end,
    }
  })
}

export interface LeavePlan {
  leaveBy: string
  leaveByIso: string
  leaveAt: Date
  breakdownMinutes: { airportBuffer: number; travel: number; fogMargin: number }
  assumptions: string
}

/** When to leave for the airport: airline buffer + road time + a fog margin. */
export function leaveBy(
  departure: Date,
  band: RiskBand,
  travelMinutes = 60,
  international = false,
): LeavePlan {
  if (!(travelMinutes >= 5 && travelMinutes <= 300)) {
    throw new Error('travel_minutes must be between 5 and 300')
  }
  const airport = AIRPORT_BUFFER_MIN[international ? 'international' : 'domestic']
  const fog = FOG_ROAD_BUFFER_MIN[band] ?? 0
  const leaveAt = new Date(departure.getTime() - (airport + travelMinutes + fog) * MINUTE_MS)
  return {
    leaveBy: fmtIst(leaveAt),
    leaveByIso: istIso(leaveAt),
    leaveAt,
    breakdownMinutes: { airportBuffer: airport, travel: travelMinutes, fogMargin: fog },
    assumptions: 'Airport buffer is typical airline guidance; fog margin is a heuristic.',
  }
}
