/** Shapes returned by the Fogcast HTTP API (backend/api/app.py, backend/agent/app.py). */

export interface ForecastHour {
  target_time: string
  lead_h?: number
  p_low_vis: number | null
}

export interface ForecastInputs {
  last_metar?: string | null
  metar_age_min?: number | null
  metar_count?: number
  forecast_hours?: number
  degraded?: boolean
}

/** One airport in the directory, with its highest fog risk in the next 24 hours. */
export interface Airport {
  /** ICAO code, e.g. VIDP. */
  code: string
  iata: string
  city: string
  name: string
  lat: number
  lon: number
  peak_24h: number | null
}

export interface Forecast {
  /** ICAO code of the airport the forecast is for (absent on older items: Delhi). */
  station?: string
  issue_time: string
  generated_at: string
  model_version: string
  low_vis_threshold_m?: number
  inputs?: ForecastInputs
  hours: ForecastHour[]
  age_minutes: number
  stale: boolean
}

export interface Observation {
  time: string
  vis_m: number | null
  low_vis: boolean | null
}

export interface ObservationsResponse {
  observations: Observation[]
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
}

export interface MessageAction {
  type: 'message'
  whatsapp: string
  sms: string
  email: string
  text: string
}

export interface CalendarAction {
  type: 'calendar'
  title: string
  time: string
  ics: string
}

export type AgentAction = MessageAction | CalendarAction

export interface AgentResponse {
  reply: string
  actions: AgentAction[]
  forecast: { issue_time: string; model_version?: string | null }
  /** Names of the tools the agent called to produce the answer. */
  steps?: string[]
  stop_reason?: string
  usage?: { inputTokens?: number | null; outputTokens?: number | null; totalTokens?: number | null }
}

export interface ReplayIssue {
  issue_time: string
  hours: { target_time: string; p_low_vis: number }[]
}

export interface ReplayNight {
  night: string
  station: string
  issues: ReplayIssue[]
  observations: Observation[]
}

export interface ReplayIndex {
  /** Delhi's nights. */
  nights: string[]
  /** Nights for the other airports, by ICAO code; their files sit in a folder per airport. */
  stations?: Record<string, string[]>
}
