/**
 * A flight looked up by its number. The schedule source answers for the current day only, so
 * this fills the trip form for a flight today; any other flight is entered by hand.
 */
import { istInputValue } from './time'
import type { Direction } from './trip'

export interface FlightInfo {
  /** As the schedule writes it: "6E2045". */
  flight: string
  /** "scheduled", or "cancelled", "delayed" and the like. */
  status: string
  /** IATA codes of the two ends. */
  from: string
  to: string
  departure: string
  arrival: string | null
  /** True when one end is outside India. */
  international: boolean
  /** ICAO code of each end that Fogcast forecasts, or null. */
  fromStation: string | null
  toStation: string | null
}

const text = (value: unknown, pattern: RegExp): string | null =>
  typeof value === 'string' && pattern.test(value) ? value : null
const time = (value: unknown): string | null =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null

/** A lookup response the form can use, or null when it is not one. */
export function cleanFlight(value: unknown): FlightInfo | null {
  if (typeof value !== 'object' || value === null) return null
  const body = value as Record<string, unknown>
  const flight = text(body.flight, /^[A-Z0-9]{3,8}$/)
  const from = text(body.from, /^[A-Z]{3}$/)
  const to = text(body.to, /^[A-Z]{3}$/)
  const departure = time(body.departure)
  if (!flight || !from || !to || !departure) return null
  return {
    flight,
    status: text(body.status, /^[a-z]{3,12}$/) ?? 'scheduled',
    from,
    to,
    departure,
    arrival: time(body.arrival),
    international: body.international === true,
    fromStation: text(body.from_station, /^[A-Z]{4}$/),
    toStation: text(body.to_station, /^[A-Z]{4}$/),
  }
}

/** "6e 2045" → "6E2045"; null when it does not look like a flight number. */
export function flightNumber(input: string): string | null {
  const match = /^([A-Z][A-Z0-9]|[0-9][A-Z])[\s-]?([0-9]{1,4})$/.exec(input.trim().toUpperCase())
  return match ? `${match[1]}${Number(match[2])}` : null
}

export interface FlightFill {
  station: string
  direction: Direction
  international: boolean
  /** IST "YYYY-MM-DDTHH:MM", as the trip form holds it. */
  flight: string
}

/**
 * Which end of the flight the trip check is about. The airport already on screen wins when
 * the flight touches it; otherwise the departure end, then the arrival end.
 */
export function fillFromFlight(info: FlightInfo, current: string): FlightFill | null {
  const departing = (station: string): FlightFill => ({
    station,
    direction: 'departure',
    international: info.international,
    flight: istInputValue(new Date(info.departure)),
  })
  const arriving = (station: string): FlightFill | null =>
    info.arrival
      ? { station, direction: 'arrival', international: info.international, flight: istInputValue(new Date(info.arrival)) }
      : null
  if (info.fromStation === current) return departing(current)
  if (info.toStation === current) return arriving(current) ?? (info.fromStation ? departing(info.fromStation) : null)
  if (info.fromStation) return departing(info.fromStation)
  return info.toStation ? arriving(info.toStation) : null
}
