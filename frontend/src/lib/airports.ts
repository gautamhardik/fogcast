/** The airports Fogcast covers. The live list comes from GET /airports; this is the fallback. */
import type { Airport } from './types'

export const DEFAULT_AIRPORT = 'VIDP'

export const DELHI: Airport = {
  code: 'VIDP',
  iata: 'DEL',
  city: 'Delhi',
  name: 'Indira Gandhi International',
  lat: 28.5665,
  lon: 77.1031,
  peak_24h: null,
}

const STORAGE_KEY = 'fogcast.airport'

/** The airport picked on an earlier visit, if the browser still has it. */
export function savedAirport(): string {
  try {
    const code = localStorage.getItem(STORAGE_KEY) ?? ''
    return /^[A-Z]{4}$/.test(code) ? code : DEFAULT_AIRPORT
  } catch {
    return DEFAULT_AIRPORT
  }
}

export function saveAirport(code: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, code)
  } catch {
    // Private browsing can refuse storage; the choice then lasts for this visit only.
  }
}

/** The chosen airport from the list, or the first one listed when the choice is not on it. */
export function pickAirport(airports: Airport[], code: string): Airport {
  return airports.find((a) => a.code === code) ?? airports.find((a) => a.code === DEFAULT_AIRPORT) ?? airports[0] ?? DELHI
}
