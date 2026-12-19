/**
 * Demo-mode data. Used only when VITE_API_URL is unset, and labelled as demo in the UI.
 * Everything is generated relative to the current time so the forecast always looks current,
 * and it is deterministic for a given hour so the screens do not flicker between polls.
 */
import { icsEvent, shareLinks } from '../lib/share'
import { fmtIst, fmtIstClock, HOUR_MS, istParts, MINUTE_MS, parseIst } from '../lib/time'
import { assess, hoursFromItem, leaveBy, saferWindows, type Direction } from '../lib/trip'
import { BAND_LABEL, fmtPercent } from '../lib/risk'
import { DEFAULT_AIRPORT } from '../lib/airports'
import type { AgentAction, AgentResponse, Airport, Forecast, Observation } from '../lib/types'

export const DEMO_MODEL_VERSION = 'demo-sample'

/** Hours since IST midnight as a decimal. */
function istClock(moment: Date): number {
  const p = istParts(moment)
  return p.hour + p.minute / 60
}

/** Small repeatable wobble in [-1, 1] so curves are not perfectly smooth. */
function wobble(seed: number): number {
  const x = Math.sin(seed * 127.1) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

/** A radiation-fog shape: builds after midnight, peaks near sunrise, burns off by late morning. */
function fogShape(clock: number): number {
  const centre = 6.4
  const width = clock < centre ? 2.6 : 1.7
  return Math.exp(-((clock - centre) ** 2) / (2 * width * width))
}

function dayIndex(moment: Date): number {
  const p = istParts(moment)
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / (24 * HOUR_MS))
}

/** Sample airports with how foggy each is made to look relative to Delhi. */
const DEMO_AIRPORTS: (Omit<Airport, 'peak_24h'> & { fog: number })[] = [
  { code: 'VIDP', iata: 'DEL', city: 'Delhi', name: 'Indira Gandhi International', lat: 28.57, lon: 77.1, fog: 1 },
  { code: 'VIAR', iata: 'ATQ', city: 'Amritsar', name: 'Sri Guru Ram Dass Jee International', lat: 31.71, lon: 74.8, fog: 1.5 },
  { code: 'VILK', iata: 'LKO', city: 'Lucknow', name: 'Chaudhary Charan Singh International', lat: 26.76, lon: 80.89, fog: 0.8 },
  { code: 'VIJP', iata: 'JAI', city: 'Jaipur', name: 'Jaipur International', lat: 26.82, lon: 75.81, fog: 0.15 },
  { code: 'VEBN', iata: 'VNS', city: 'Varanasi', name: 'Lal Bahadur Shastri International', lat: 25.45, lon: 82.86, fog: 1.2 },
  { code: 'VEPT', iata: 'PAT', city: 'Patna', name: 'Jay Prakash Narayan International', lat: 25.59, lon: 85.09, fog: 1.1 },
  { code: 'VECC', iata: 'CCU', city: 'Kolkata', name: 'Netaji Subhas Chandra Bose International', lat: 22.65, lon: 88.45, fog: 0.35 },
  { code: 'VEGT', iata: 'GAU', city: 'Guwahati', name: 'Lokpriya Gopinath Bordoloi International', lat: 26.11, lon: 91.59, fog: 0.45 },
]

const fogFactor = (station: string): number => DEMO_AIRPORTS.find((a) => a.code === station)?.fog ?? 1

export function demoAirports(now: Date = new Date()): Airport[] {
  return DEMO_AIRPORTS.map(({ code, iata, city, name, lat, lon }) => ({
    code,
    iata,
    city,
    name,
    lat,
    lon,
    peak_24h: Math.max(...demoForecast(now, code).hours.slice(0, 24).map((h) => h.p_low_vis ?? 0)),
  }))
}

export function demoForecast(now: Date = new Date(), station: string = DEFAULT_AIRPORT): Forecast {
  const fog = fogFactor(station)
  const issue = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
  const generated = new Date(now.getTime() - 12 * MINUTE_MS)
  const targets = Array.from({ length: 48 }, (_, i) => new Date(issue.getTime() + (i + 1) * HOUR_MS))
  const firstFoggy = targets.find((t) => fogShape(istClock(t)) > 0.6) ?? issue
  const firstMorning = dayIndex(firstFoggy)
  const hours = targets.map((target, i) => {
    // The first morning in view is a dense-fog night; the following one is milder.
    const strength = (dayIndex(target) === firstMorning ? 0.56 : 0.24) * fog
    const p = 0.015 + strength * fogShape(istClock(target)) + 0.012 * wobble(i + 1)
    return {
      target_time: target.toISOString(),
      lead_h: i + 1,
      p_low_vis: Math.round(Math.min(0.97, Math.max(0.004, p)) * 1000) / 1000,
    }
  })
  const age = (now.getTime() - generated.getTime()) / MINUTE_MS
  return {
    station,
    issue_time: issue.toISOString(),
    generated_at: generated.toISOString(),
    model_version: DEMO_MODEL_VERSION,
    low_vis_threshold_m: 550,
    inputs: {
      last_metar: new Date(now.getTime() - 25 * MINUTE_MS).toISOString(),
      metar_age_min: 25,
      metar_count: 61,
      forecast_hours: 144,
      degraded: false,
    },
    hours,
    age_minutes: Math.round(age * 10) / 10,
    stale: false,
  }
}

export function demoObservations(now: Date = new Date(), station: string = DEFAULT_AIRPORT): Observation[] {
  const fog = Math.min(1, fogFactor(station))
  const latest = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS
  const today = dayIndex(now)
  return Array.from({ length: 48 }, (_, i) => {
    const time = new Date(latest - (47 - i) * HOUR_MS)
    const clock = istClock(time)
    // Yesterday morning was foggy; the morning before only hazy.
    const depth = dayIndex(time) === today - 1 ? 0.97 : dayIndex(time) === today ? 0.55 : 0.72
    const haze = 3200 + 900 * Math.sin(((clock - 9) / 24) * 2 * Math.PI) + 250 * wobble(i + 60)
    const vis = Math.max(50, haze * (1 - depth * fog * fogShape(clock)))
    const rounded = vis < 800 ? Math.round(vis / 50) * 50 : Math.round(vis / 100) * 100
    return { time: time.toISOString(), vis_m: rounded, low_vis: rounded < 550 }
  })
}

const CLOCK = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/
const MERIDIEM = /\b(1[0-2]|0?[1-9])\s*(am|pm)\b/i

function clockFrom(message: string): string | null {
  const clock = CLOCK.exec(message)
  if (clock) return `${clock[1]}:${clock[2]}`
  const meridiem = MERIDIEM.exec(message)
  if (!meridiem) return null
  const hour = (Number(meridiem[1]) % 12) + (meridiem[2]?.toLowerCase() === 'pm' ? 12 : 0)
  return `${hour}:00`
}

function flightTimeFrom(message: string, now: Date): Date | null {
  const clock = clockFrom(message)
  if (clock === null) return null
  const next = parseIst(clock, now)
  // "tomorrow" means the next calendar day in IST, even if that clock time is still ahead today.
  const sameDay = istParts(next).day === istParts(now).day
  return /\btomorrow\b/i.test(message) && sameDay ? new Date(next.getTime() + 24 * HOUR_MS) : next
}

/**
 * A stand-in for the trip agent. It runs the same deterministic trip logic on the demo
 * forecast and wraps the result in a reply with a share draft and a calendar reminder, so
 * the chat screen shows the real response shape.
 */
export function demoAgentReply(
  message: string,
  now: Date = new Date(),
  station: string = DEFAULT_AIRPORT,
): AgentResponse {
  const forecast = demoForecast(now, station)
  const city = DEMO_AIRPORTS.find((a) => a.code === station)?.city ?? 'Delhi'
  const hours = hoursFromItem(forecast)
  const meta = { issue_time: forecast.issue_time, model_version: forecast.model_version }
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  const when = flightTimeFrom(message, now)
  if (when === null) {
    const peak = hours.reduce((best, h) => (h.probability > best.probability ? h : best))
    return {
      reply:
        `Over the next 48 hours the highest dense-fog risk at ${city} airport is ` +
        `${fmtPercent(peak.probability)} around ${fmtIst(peak.time)}.\n\n` +
        `Tell me your flight time (for example "my flight leaves at 06:05") and whether you ` +
        `are departing or arriving, and I will check the risk, suggest when to leave and ` +
        `draft a message you can share.`,
      actions: [],
      forecast: meta,
      stop_reason: 'end_turn',
      usage,
    }
  }
  const direction: Direction = /\b(land|arriv|pick)/i.test(message) ? 'arrival' : 'departure'
  const international = /\binternational\b/i.test(message)
  const result = assess(hours, when, direction)
  if (!result.covered) {
    return { reply: result.note, actions: [], forecast: meta, stop_reason: 'end_turn', usage }
  }
  const lines = [
    `For your ${direction} at ${result.flightTime}, the dense-fog risk is ` +
      `${BAND_LABEL[result.band].toLowerCase()}: it peaks at ${fmtPercent(result.peakProbability)} ` +
      `around ${result.peakTime}.`,
  ]
  const actions: AgentAction[] = []
  let shareText = `Fog risk for my ${direction} at ${result.flightTime} is ${result.band} (${fmtPercent(result.peakProbability)}).`
  if (direction === 'departure') {
    const plan = leaveBy(when, result.band, 60, international)
    const b = plan.breakdownMinutes
    lines.push(
      `Leave by ${plan.leaveBy}. That allows ${b.airportBuffer} min at the airport, ` +
        `${b.travel} min on the road and a ${b.fogMargin} min fog margin.`,
    )
    shareText += ` I plan to leave by ${fmtIstClock(plan.leaveAt)} IST.`
    actions.push({
      type: 'calendar',
      title: 'Leave for the airport',
      time: plan.leaveBy,
      ics: icsEvent('Leave for the airport', plan.leaveAt, 30, lines.join(' ')),
    })
  }
  if (result.band !== 'low') {
    const safer = saferWindows(hours, when).slice(0, 2)
    if (safer.length > 0) {
      lines.push(
        `Lower-risk windows nearby: ${safer.map((w) => `${w.from} to ${w.to}`).join('; ')}.`,
      )
    }
  }
  lines.push('I have drafted a message you can share and a reminder for your calendar.')
  actions.unshift({ type: 'message', ...shareLinks(shareText) })
  const steps = ['assess_flight', 'plan_leave_time', 'find_safer_times', 'prepare_message', 'add_reminder']
  return { reply: lines.join('\n\n'), actions, steps, forecast: meta, stop_reason: 'end_turn', usage }
}
