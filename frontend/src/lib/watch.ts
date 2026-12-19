/**
 * A flight the visitor asked Fogcast to keep an eye on. It lives only in this browser
 * (localStorage): nothing is sent anywhere, so there is no account and nothing to abuse.
 */
import { useSyncExternalStore } from 'react'
import { riskBand, type RiskBand } from './risk'
import { HOUR_MS } from './time'
import { assess, leaveBy, type Assessment, type Direction, type HourRisk, type LeavePlan } from './trip'

export interface Watch {
  /** ICAO code and city of the airport the flight uses. */
  station: string
  city: string
  /** Scheduled flight time, ISO. */
  when: string
  direction: Direction
  international: boolean
  travelMinutes: number
  /** What the forecast said when the visitor last looked. */
  seenProbability: number
  seenLeaveAt: string | null
}

const KEY = 'fogcast.watch.v1'
const CHANGED = 'fogcast:watch'
/** A change smaller than this, within the same band, is not worth pointing out. */
const NOTABLE_POINTS = 10

function parse(raw: string | null): Watch | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<Watch>
    const ok =
      typeof v.station === 'string' && /^[A-Z]{4}$/.test(v.station) &&
      typeof v.city === 'string' &&
      typeof v.when === 'string' && !Number.isNaN(Date.parse(v.when)) &&
      (v.direction === 'departure' || v.direction === 'arrival') &&
      typeof v.international === 'boolean' &&
      typeof v.travelMinutes === 'number' &&
      typeof v.seenProbability === 'number' &&
      (v.seenLeaveAt === null || typeof v.seenLeaveAt === 'string')
    return ok ? (v as Watch) : null
  } catch {
    return null
  }
}

function read(): string | null {
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function loadWatch(): Watch | null {
  return parse(read())
}

export function saveWatch(watch: Watch | null): void {
  try {
    if (watch) window.localStorage.setItem(KEY, JSON.stringify(watch))
    else window.localStorage.removeItem(KEY)
  } catch {
    // Private browsing can refuse storage; the watch then lasts for this page only.
  }
  window.dispatchEvent(new Event(CHANGED))
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener('storage', onChange)
  }
}

let cache: { raw: string | null; watch: Watch | null } = { raw: null, watch: null }
function snapshot(): Watch | null {
  const raw = read()
  if (raw !== cache.raw) cache = { raw, watch: parse(raw) }
  return cache.watch
}

/** The watched flight, kept in step across the page and across tabs. */
export function useWatch(): Watch | null {
  return useSyncExternalStore(subscribe, snapshot, () => null)
}

/** A watch is finished an hour after the flight. */
export function isOver(watch: Watch, now: Date): boolean {
  return Date.parse(watch.when) + HOUR_MS < now.getTime()
}

export interface WatchStatus {
  assessment: Assessment
  plan: LeavePlan | null
  /** Change in the peak chance since the visitor last looked, in percentage points. */
  points: number
  wasBand: RiskBand
  /** Minutes the leave-by time moved; negative means leave earlier. */
  leaveShiftMinutes: number | null
  /** Whether the change is worth pointing out. */
  changed: boolean
  /** Whether the risk moved up a band, which is worth a notification. */
  worse: boolean
}

const ORDER: Record<RiskBand, number> = { low: 0, moderate: 1, high: 2 }

/** The watched flight against the current forecast, or null when the forecast does not reach it. */
export function watchStatus(watch: Watch, hours: HourRisk[]): WatchStatus | null {
  const when = new Date(watch.when)
  const assessment = assess(hours, when, watch.direction)
  if (!assessment.covered) return null
  const plan =
    watch.direction === 'departure'
      ? leaveBy(when, assessment.band, watch.travelMinutes, watch.international)
      : null
  const points = Math.round((assessment.peakProbability - watch.seenProbability) * 100)
  const wasBand = riskBand(watch.seenProbability)
  const leaveShiftMinutes =
    plan && watch.seenLeaveAt
      ? Math.round((plan.leaveAt.getTime() - Date.parse(watch.seenLeaveAt)) / 60_000)
      : null
  return {
    assessment,
    plan,
    points,
    wasBand,
    leaveShiftMinutes,
    changed: wasBand !== assessment.band || Math.abs(points) >= NOTABLE_POINTS,
    worse: ORDER[assessment.band] > ORDER[wasBand],
  }
}

/** The watch with "last looked" moved to what the forecast says now. */
export function markSeen(watch: Watch, status: WatchStatus): Watch {
  return {
    ...watch,
    seenProbability: status.assessment.peakProbability,
    seenLeaveAt: status.plan ? status.plan.leaveAt.toISOString() : null,
  }
}
