import { trf } from './i18n'
/**
 * India Standard Time helpers. IST is a fixed UTC+05:30 offset with no daylight saving, so
 * shifting the instant and reading UTC fields is exact and independent of the viewer's time zone.
 */

const IST_OFFSET_MS = 330 * 60_000
export const HOUR_MS = 3_600_000
export const MINUTE_MS = 60_000
export const DAY_MS = 24 * HOUR_MS

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

export interface IstParts {
  year: number
  /** 1–12 */
  month: number
  day: number
  hour: number
  minute: number
  /** 0 = Sunday */
  weekday: number
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function istParts(moment: Date): IstParts {
  const shifted = new Date(moment.getTime() + IST_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(),
  }
}

/** The instant at which an IST wall clock shows the given date and time. */
export function fromIst(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS)
}

/** "Fri 18 Dec, 06:05 IST" */
export function fmtIst(moment: Date): string {
  const p = istParts(moment)
  return `${WEEKDAYS[p.weekday]} ${pad(p.day)} ${MONTHS[p.month - 1]}, ${pad(p.hour)}:${pad(p.minute)} IST`
}

/** "06:05" */
export function fmtIstClock(moment: Date): string {
  const p = istParts(moment)
  return `${pad(p.hour)}:${pad(p.minute)}`
}

/** "Fri 18 Dec" */
export function fmtIstDay(moment: Date): string {
  const p = istParts(moment)
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`
}

/** "18 Dec 06:05" */
export function fmtIstShort(moment: Date): string {
  const p = istParts(moment)
  return `${pad(p.day)} ${MONTHS[p.month - 1]} ${pad(p.hour)}:${pad(p.minute)}`
}

/** "2026-12-18T02:30+05:30" */
export function istIso(moment: Date): string {
  const p = istParts(moment)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}+05:30`
}

/** Value for an <input type="datetime-local"> that the user reads as IST. */
export function istInputValue(moment: Date): string {
  return istIso(moment).slice(0, 16)
}

/** "today", "tomorrow" or the weekday and date, relative to `now` in IST. */
export function relativeIstDay(moment: Date, now: Date): string {
  const a = istParts(moment)
  const b = istParts(now)
  const days = Math.round(
    (Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / DAY_MS,
  )
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return fmtIstDay(moment)
}

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/
const CLOCK = /^(\d{1,2}):(\d{2})$/

function validDate(year: number, month: number, day: number): boolean {
  const probe = new Date(Date.UTC(year, month - 1, day))
  return probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
}

/**
 * Parse a time given in IST: 'YYYY-MM-DD HH:MM', 'YYYY-MM-DDTHH:MM' (seconds optional) or
 * 'HH:MM' (the next such time after `now`). Mirrors `parse_ist` in backend/agent/logic.py.
 */
export function parseIst(text: string, now: Date): Date {
  const cleaned = text.trim().toUpperCase().replace('IST', '').trim()
  const full = DATE_TIME.exec(cleaned)
  if (full) {
    const [year, month, day, hour, minute, second] = full.slice(1).map((v) => Number(v ?? 0)) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ]
    if (validDate(year, month, day) && hour < 24 && minute < 60 && second < 60) {
      return reanchorYear(year, month, day, hour, minute, second, now)
    }
  }
  const clock = CLOCK.exec(cleaned)
  if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) {
    const local = istParts(now)
    const candidate = fromIst(local.year, local.month, local.day, Number(clock[1]), Number(clock[2]))
    return candidate.getTime() > now.getTime()
      ? candidate
      : new Date(candidate.getTime() + DAY_MS)
  }
  throw new Error(`Could not read the time '${text}'. Use 'YYYY-MM-DD HH:MM' in IST, or 'HH:MM'.`)
}

/**
 * A date more than 30 days from now is moved to the same day and time in the year that puts
 * it closest to now (the backend does this because language models sometimes write the wrong
 * year; kept here so both sides agree).
 */
function reanchorYear(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  now: Date,
): Date {
  const moment = fromIst(year, month, day, hour, minute, second)
  if (Math.abs(moment.getTime() - now.getTime()) <= 30 * DAY_MS) return moment
  const thisYear = istParts(now).year
  let best: Date | null = null
  for (const candidateYear of [thisYear - 1, thisYear, thisYear + 1]) {
    if (!validDate(candidateYear, month, day)) continue // 29 February in a non-leap year
    const candidate = fromIst(candidateYear, month, day, hour, minute, second)
    if (
      best === null ||
      Math.abs(candidate.getTime() - now.getTime()) < Math.abs(best.getTime() - now.getTime())
    ) {
      best = candidate
    }
  }
  return best ?? moment
}

/** "12 min ago", "2 h 5 min ago" */
export function fmtAge(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes))
  if (whole < 1) return 'just now'
  if (whole < 60) return trf('{n} min ago', { n: whole })
  const hours = Math.floor(whole / 60)
  const rest = whole % 60
  return rest === 0 ? `${hours} h ago` : `${hours} h ${rest} min ago`
}

/** "3 h 5 min", "45 min" */
export function fmtDuration(minutes: number): string {
  const whole = Math.round(minutes)
  const hours = Math.floor(whole / 60)
  const rest = whole % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}
