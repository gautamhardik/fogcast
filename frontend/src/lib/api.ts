/** Client for the Fogcast HTTP API, with a demo mode that serves local sample data. */
import { config, type AppConfig } from '../config'
import { DEFAULT_AIRPORT } from './airports'
import { cleanFlight, type FlightInfo } from './flight'
import { cleanAgentResponse, cleanAirports, cleanForecast, cleanObservations } from './validate'
import { demoAgentReply, demoAirports, demoForecast, demoObservations } from '../demo/fixtures'
import type {
  AgentResponse,
  Airport,
  ChatTurn,
  Forecast,
  Observation,
  ReplayIndex,
  ReplayNight,
} from './types'

export const MAX_MESSAGE_CHARS = 1000
export const MAX_HISTORY_TURNS = 10
export const MAX_TURN_CHARS = 2000
export const DAILY_QUESTION_LIMIT = config.dailyLimit
/** Questions a visitor can ask without an account each day (the server enforces it). */
export const GUEST_QUESTION_LIMIT = config.guestLimit

export type ApiErrorKind =
  | 'unauthorized'
  | 'rate_limited'
  | 'unavailable'
  | 'invalid'
  | 'network'
  | 'unknown'

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number

  constructor(kind: ApiErrorKind, status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
  }
}

function kindFor(status: number): ApiErrorKind {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status === 429) return 'rate_limited'
  if (status === 400 || status === 413 || status === 422) return 'invalid'
  if (status >= 500) return 'unavailable'
  return 'unknown'
}

const MESSAGES: Record<ApiErrorKind, string> = {
  unauthorized: 'Your session has expired. Please sign in again.',
  rate_limited: `You have reached today's limit of ${DAILY_QUESTION_LIMIT} questions. It resets at midnight IST.`,
  unavailable: 'The service is busy or has no forecast yet. Please try again shortly.',
  invalid: 'That request could not be read. Please shorten or rephrase it.',
  network: 'Could not reach the service. Check your connection and try again.',
  unknown: 'Something went wrong. Please try again.',
}

async function request<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    throw new ApiError('network', 0, MESSAGES.network)
  }
  if (!response.ok) {
    const kind = kindFor(response.status)
    throw new ApiError(kind, response.status, MESSAGES[kind])
  }
  try {
    return (await response.json()) as T
  } catch {
    throw new ApiError('unknown', response.status, MESSAGES.unknown)
  }
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** History the API accepts: the last ten turns, each within the per-turn size limit. */
export function trimHistory(history: ChatTurn[]): ChatTurn[] {
  return history
    .filter((turn) => turn.text.trim() !== '')
    .slice(-MAX_HISTORY_TURNS)
    .map((turn) => ({ role: turn.role, text: turn.text.slice(0, MAX_TURN_CHARS) }))
}

export interface ApiClient {
  /** Airports with a published forecast. */
  airports(): Promise<Airport[]>
  /** `station` is an ICAO code; Delhi when left out. */
  forecast(station?: string): Promise<Forecast>
  observations(station?: string): Promise<Observation[]>
  /** The forecast issued about a day ago, for checking against what was observed since. */
  lookback(station?: string): Promise<Forecast>
  /** A flight today, by number; null when the schedule has none. */
  flight(number: string): Promise<FlightInfo | null>
  /** Signed in with an id token, or as a guest (tighter limits) when idToken is null. */
  askAgent(
    message: string,
    history: ChatTurn[],
    idToken: string | null,
    station?: string,
  ): Promise<AgentResponse>
}

/** Query string for one airport; the default airport needs none. */
const forStation = (station: string | undefined): string =>
  station && station !== DEFAULT_AIRPORT ? `?station=${encodeURIComponent(station)}` : ''

export function createApi(cfg: AppConfig, demoDelayMs = 900): ApiClient {
  if (cfg.demo) {
    return {
      airports: async () => demoAirports(),
      forecast: async (station) => demoForecast(new Date(), station),
      observations: async (station) => demoObservations(new Date(), station),
      lookback: async (station) => demoForecast(new Date(Date.now() - 24 * 3_600_000), station),
      flight: async (number) => {
        await delay(demoDelayMs)
        // A made-up morning departure from Delhi, on the half hour, a few hours from now.
        const departs = Math.ceil((Date.now() + 4 * 3_600_000) / 1_800_000) * 1_800_000
        return {
          flight: number, status: 'scheduled', international: false, from: 'DEL', to: 'BOM', fromStation: 'VIDP', toStation: null,
          departure: new Date(departs).toISOString(),
          arrival: new Date(departs + 2 * 3_600_000).toISOString(),
        }
      },
      askAgent: async (message, _history, _token, station) => {
        await delay(demoDelayMs)
        return demoAgentReply(message.slice(0, MAX_MESSAGE_CHARS), new Date(), station)
      },
    }
  }
  return {
    airports: async () => cleanAirports(await request<unknown>(`${cfg.apiUrl}/airports`, {}, 15_000)),
    forecast: async (station) => {
      const url = `${cfg.apiUrl}/forecast${forStation(station)}`
      const forecast = cleanForecast(await request<unknown>(url, {}, 15_000))
      if (!forecast) throw new ApiError('unknown', 200, MESSAGES.unknown)
      return forecast
    },
    observations: async (station) =>
      cleanObservations(
        await request<unknown>(`${cfg.apiUrl}/observations${forStation(station)}`, {}, 15_000),
      ),
    lookback: async (station) => {
      const forecast = cleanForecast(
        await request<unknown>(`${cfg.apiUrl}/lookback${forStation(station)}`, {}, 15_000),
      )
      if (!forecast) throw new Error('The earlier forecast could not be read.')
      return forecast
    },
    flight: async (number) => {
      try {
        const url = `${cfg.apiUrl}/flight?number=${encodeURIComponent(number)}`
        return cleanFlight(await request<unknown>(url, {}, 12_000))
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null
        throw error
      }
    },
    askAgent: async (message, history, idToken, station) =>
      cleanAgentResponse(await request<unknown>(
        idToken ? `${cfg.apiUrl}/agent` : `${cfg.apiUrl}/agent/guest`,
        {
          method: 'POST',
          headers: idToken
            ? { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` }
            : { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: message.slice(0, MAX_MESSAGE_CHARS),
            history: trimHistory(history),
            ...(station && station !== DEFAULT_AIRPORT ? { station } : {}),
          }),
        },
        35_000,
      )),
  }
}

export const api: ApiClient = createApi(config)

/** Replay files are static assets shipped with the site, in demo mode and live mode alike. */
const dataUrl = (path: string): string => `${import.meta.env.BASE_URL}data/${path}`

const nightNames = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((n): n is string => typeof n === 'string' && /^[\w-]+$/.test(n)) : []

export interface ReplayList {
  nights: string[]
  /** The airport the nights belong to: the one asked for, or Delhi when it has none. */
  station: string
}

/** Replay nights for an airport, falling back to Delhi's when it has none of its own. */
export async function fetchReplayIndex(station: string = DEFAULT_AIRPORT): Promise<ReplayList> {
  const index = await request<ReplayIndex>(dataUrl('replay/index.json'), {}, 15_000)
  const own = /^[A-Z]{4}$/.test(station) ? nightNames(index.stations?.[station]) : []
  if (station !== DEFAULT_AIRPORT && own.length > 0) return { nights: own, station }
  return { nights: nightNames(index.nights), station: DEFAULT_AIRPORT }
}

export function fetchReplayNight(name: string, station: string = DEFAULT_AIRPORT): Promise<ReplayNight> {
  const folder = station === DEFAULT_AIRPORT ? '' : `${station.toLowerCase()}/`
  return request<ReplayNight>(dataUrl(`replay/${folder}${encodeURIComponent(name)}.json`), {}, 15_000)
}
