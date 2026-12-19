/**
 * Data from outside the app (the API, or a chat saved in this tab) is checked here before any
 * screen renders it. A field that is missing or the wrong type is dropped or defaulted, so one
 * malformed item can never take the page down.
 */
import type { AgentAction, AgentResponse, Airport, ChatTurn, Forecast, ForecastHour, Observation } from './types'

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value))

/** Actions the screen can show; anything incomplete is left out. */
export function cleanActions(value: unknown): AgentAction[] {
  if (!Array.isArray(value)) return []
  const actions: AgentAction[] = []
  for (const item of value as unknown[]) {
    if (!isObject(item)) continue
    if (item.type === 'calendar' && isText(item.title) && isText(item.time) && isText(item.ics)) {
      actions.push({ type: 'calendar', title: item.title, time: item.time, ics: item.ics })
    } else if (item.type === 'message' && isText(item.text) && item.text.trim() !== '') {
      actions.push({
        type: 'message',
        text: item.text,
        whatsapp: isText(item.whatsapp) ? item.whatsapp : '',
        sms: isText(item.sms) ? item.sms : '',
        email: isText(item.email) ? item.email : '',
      })
    }
  }
  return actions
}

export function cleanAgentResponse(value: unknown): AgentResponse {
  const body = isObject(value) ? value : {}
  const forecast = isObject(body.forecast) && isTime(body.forecast.issue_time) ? body.forecast : null
  return {
    reply: isText(body.reply) ? body.reply : '',
    actions: cleanActions(body.actions),
    steps: cleanSteps(body.steps),
    forecast: {
      issue_time: forecast ? (forecast.issue_time as string) : '',
      model_version: forecast && isText(forecast.model_version) ? forecast.model_version : null,
    },
  }
}

/** A forecast the screens can draw, or null when the response is not one. */
export function cleanForecast(value: unknown): Forecast | null {
  if (!isObject(value) || !Array.isArray(value.hours) || !isTime(value.issue_time)) return null
  const hours: ForecastHour[] = []
  for (const hour of value.hours as unknown[]) {
    if (!isObject(hour) || !isTime(hour.target_time)) continue
    const p = hour.p_low_vis
    hours.push({
      target_time: hour.target_time,
      lead_h: isNumber(hour.lead_h) ? hour.lead_h : undefined,
      p_low_vis: isNumber(p) ? Math.min(1, Math.max(0, p)) : null,
    })
  }
  if (hours.length === 0) return null
  const inputs = isObject(value.inputs) ? (value.inputs as Forecast['inputs']) : undefined
  return {
    station: isText(value.station) ? value.station : undefined,
    issue_time: value.issue_time,
    generated_at: isTime(value.generated_at) ? value.generated_at : value.issue_time,
    model_version: isText(value.model_version) ? value.model_version : 'unknown',
    low_vis_threshold_m: isNumber(value.low_vis_threshold_m) ? value.low_vis_threshold_m : undefined,
    inputs,
    hours,
    age_minutes: isNumber(value.age_minutes) ? value.age_minutes : 0,
    stale: value.stale === true,
  }
}

/** The airport directory: entries without a code and a city are left out. */
export function cleanAirports(value: unknown): Airport[] {
  const list = isObject(value) ? value.airports : value
  if (!Array.isArray(list)) return []
  const airports: Airport[] = []
  for (const item of list as unknown[]) {
    if (!isObject(item) || !isText(item.code) || !/^[A-Z]{4}$/.test(item.code) || !isText(item.city)) continue
    if (airports.some((a) => a.code === item.code)) continue
    airports.push({
      code: item.code,
      iata: isText(item.iata) ? item.iata : item.code,
      city: item.city,
      name: isText(item.name) ? item.name : item.city,
      lat: isNumber(item.lat) ? item.lat : 0,
      lon: isNumber(item.lon) ? item.lon : 0,
      peak_24h: isNumber(item.peak_24h) ? Math.min(1, Math.max(0, item.peak_24h)) : null,
    })
  }
  return airports
}

export function cleanObservations(value: unknown): Observation[] {
  const list = isObject(value) ? value.observations : value
  if (!Array.isArray(list)) return []
  const observations: Observation[] = []
  for (const item of list as unknown[]) {
    if (!isObject(item) || !isTime(item.time)) continue
    observations.push({
      time: item.time,
      vis_m: isNumber(item.vis_m) ? item.vis_m : null,
      low_vis: typeof item.low_vis === 'boolean' ? item.low_vis : null,
    })
  }
  return observations
}

/** Tool names are short identifiers; anything else is dropped. */
function cleanSteps(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return (value as unknown[]).filter((s): s is string => typeof s === 'string' && /^[a-z_]{3,40}$/.test(s)).slice(0, 8)
}

export interface SavedMessage extends ChatTurn {
  id: number
  actions?: AgentAction[]
  steps?: string[]
  forecast?: AgentResponse['forecast']
}

/** A chat restored from storage: only well-formed messages, with their actions re-checked. */
export function cleanSavedChat(value: unknown, limit = 40): SavedMessage[] {
  if (!Array.isArray(value)) return []
  const messages: SavedMessage[] = []
  for (const item of value as unknown[]) {
    if (!isObject(item) || !isText(item.text)) continue
    if (item.role !== 'user' && item.role !== 'assistant') continue
    const forecast = isObject(item.forecast) && isTime(item.forecast.issue_time) ? item.forecast : null
    messages.push({
      id: messages.length + 1,
      role: item.role,
      text: item.text,
      actions: item.role === 'assistant' ? cleanActions(item.actions) : undefined,
      steps: item.role === 'assistant' ? cleanSteps(item.steps) : undefined,
      forecast: forecast
        ? {
            issue_time: forecast.issue_time as string,
            model_version: isText(forecast.model_version) ? forecast.model_version : null,
          }
        : undefined,
    })
  }
  return messages.slice(-limit)
}
