import { afterEach, describe, expect, it, vi } from 'vitest'
import { readConfig } from '../config'
import { demoAgentReply, demoForecast, demoObservations } from '../demo/fixtures'
import { ApiError, createApi, fetchReplayIndex, fetchReplayNight, trimHistory } from './api'
import type { ChatTurn } from './types'

const live = readConfig({
  VITE_API_URL: 'https://api.example.test/',
  VITE_USER_POOL_ID: 'ap-south-1_x',
  VITE_USER_POOL_CLIENT_ID: 'abc',
})

function respond(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('config', () => {
  it('falls back to demo mode without an API URL', () => {
    const cfg = readConfig({})
    expect(cfg.demo).toBe(true)
    expect(cfg.region).toBe('ap-south-1')
    expect(cfg.authConfigured).toBe(true)
  })

  it('strips trailing slashes and needs both Cognito ids for sign-in', () => {
    expect(live.apiUrl).toBe('https://api.example.test')
    expect(live.authConfigured).toBe(true)
    expect(readConfig({ VITE_API_URL: 'https://x.test' }).authConfigured).toBe(false)
    expect(live.googleSignIn).toBe(false)
    const google = readConfig({
      VITE_API_URL: 'https://x.test',
      VITE_AUTH_DOMAIN: 'https://fogcast-dev-ab12.auth.ap-south-1.amazoncognito.com/',
      VITE_GOOGLE_SIGN_IN: 'true',
    })
    expect(google.googleSignIn).toBe(true)
    expect(google.authDomain).toBe('fogcast-dev-ab12.auth.ap-south-1.amazoncognito.com')
  })
})

describe('live client', () => {
  it('sends the id token and a trimmed history to /agent', async () => {
    respond(200, { reply: 'ok', actions: [], forecast: { issue_time: 'x' } })
    const history: ChatTurn[] = Array.from({ length: 14 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: `turn ${i}`,
    }))
    await createApi(live).askAgent('m'.repeat(1200), history, 'token-123')
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.example.test/agent')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123')
    const body = JSON.parse(String(init.body)) as { message: string; history: ChatTurn[] }
    expect(body.message).toHaveLength(1000)
    expect(body.history).toHaveLength(10)
    expect(body.history[0]?.text).toBe('turn 4')
  })

  it('sends guests to /agent/guest without an Authorization header', async () => {
    respond(200, { reply: 'ok', actions: [], forecast: { issue_time: 'x' } })
    await createApi(live).askAgent('hi', [], null)
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.example.test/agent/guest')
    expect(init.headers as Record<string, string>).not.toHaveProperty('Authorization')
  })

  it.each([
    [401, 'unauthorized'],
    [429, 'rate_limited'],
    [503, 'unavailable'],
    [400, 'invalid'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    respond(status, { error: 'x' })
    const error = await createApi(live)
      .askAgent('hi', [], 't')
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).kind).toBe(kind)
  })

  it('reports a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(createApi(live).forecast()).rejects.toMatchObject({ kind: 'network' })
  })

  it('asks for the chosen airport, and for the default one without a parameter', async () => {
    const forecast = { issue_time: '2026-12-19T00:00:00+00:00', hours: [{ target_time: '2026-12-19T01:00:00+00:00', p_low_vis: 0.4 }] }
    respond(200, { ...forecast, station: 'VIAR' })
    expect((await createApi(live).forecast('VIAR')).station).toBe('VIAR')
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.example.test/forecast?station=VIAR')
    respond(200, forecast)
    await createApi(live).forecast('VIDP')
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.example.test/forecast')
    respond(200, { reply: 'ok', actions: [], forecast: { issue_time: 'x' } })
    await createApi(live).askAgent('hi', [], null, 'VIAR')
    const init = vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit
    expect(JSON.parse(String(init.body))).toMatchObject({ station: 'VIAR' })
  })

  it('lists airports and drops malformed entries', async () => {
    respond(200, {
      default: 'VIDP',
      airports: [
        { code: 'VIDP', iata: 'DEL', city: 'Delhi', name: 'IGI', lat: 28.6, lon: 77.1, peak_24h: 0.32 },
        { code: 'VIAR', city: 'Amritsar', peak_24h: 7 },
        { code: 'nope', city: 'Nowhere' },
        { city: 'No code' },
      ],
    })
    const airports = await createApi(live).airports()
    expect(airports.map((a) => a.code)).toEqual(['VIDP', 'VIAR'])
    expect(airports[1]).toMatchObject({ iata: 'VIAR', peak_24h: 1 })
  })

  it('unwraps the observations list', async () => {
    respond(200, { observations: [{ time: '2026-12-19T00:00:00+00:00', vis_m: 400, low_vis: true }, { time: 'not a time' }] })
    expect(await createApi(live).observations()).toHaveLength(1)
  })
})

describe('replay files', () => {
  it('uses an airport\'s own nights, and Delhi\'s when it has none', async () => {
    const index = { nights: ['2025-01-03'], stations: { VIAR: ['2024-11-15', '../x'] } }
    respond(200, index)
    expect(await fetchReplayIndex('VIAR')).toEqual({ nights: ['2024-11-15'], station: 'VIAR' })
    respond(200, index)
    expect(await fetchReplayIndex('VEGT')).toEqual({ nights: ['2025-01-03'], station: 'VIDP' })
    respond(200, { night: 'n', station: 'VIAR', issues: [], observations: [] })
    await fetchReplayNight('2024-11-15', 'VIAR')
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toMatch(/replay\/viar\/2024-11-15\.json$/)
  })
})

describe('trimHistory', () => {
  it('drops empty turns and caps turn length', () => {
    const trimmed = trimHistory([
      { role: 'user', text: '  ' },
      { role: 'assistant', text: 'a'.repeat(2500) },
    ])
    expect(trimmed).toHaveLength(1)
    expect(trimmed[0]?.text).toHaveLength(2000)
  })
})

describe('demo mode', () => {
  const now = new Date('2026-12-18T14:10:00Z') // 19:40 IST

  it('serves a current 48 h forecast with a dense-fog morning', () => {
    const forecast = demoForecast(now)
    expect(forecast.hours).toHaveLength(48)
    expect(forecast.stale).toBe(false)
    expect(new Date(forecast.hours[0]?.target_time ?? 0).getTime()).toBeGreaterThan(now.getTime())
    const peak = Math.max(...forecast.hours.map((h) => h.p_low_vis ?? 0))
    expect(peak).toBeGreaterThanOrEqual(0.3)
    expect(forecast.hours.every((h) => (h.p_low_vis ?? -1) >= 0 && (h.p_low_vis ?? 2) <= 1)).toBe(
      true,
    )
  })

  it('serves 48 h of observations that include fog', () => {
    const observations = demoObservations(now)
    expect(observations).toHaveLength(48)
    expect(observations.some((o) => o.low_vis)).toBe(true)
  })

  it('answers a flight question with a share draft and a reminder', () => {
    const reply = demoAgentReply('My flight leaves at 06:05 tomorrow', now)
    expect(reply.reply).toContain('Leave by')
    expect(reply.actions.map((a) => a.type)).toEqual(['message', 'calendar'])
    // 19:40 IST on 18 Dec: "tomorrow" is the 19th.
    expect(reply.reply).toContain('Sat 19 Dec, 06:05 IST')
  })

  it('reads "tomorrow" as the next day even when the time is still ahead today', () => {
    const early = new Date('2026-12-17T21:30:00Z') // 03:00 IST on 18 Dec
    expect(demoAgentReply('I fly at 06:05 tomorrow', early).reply).toContain('Sat 19 Dec, 06:05 IST')
    expect(demoAgentReply('I fly at 06:05', early).reply).toContain('Fri 18 Dec, 06:05 IST')
  })

  it('asks for a time when none is given', async () => {
    const reply = await createApi(readConfig({}), 0).askAgent('hello', [], '')
    expect(reply.actions).toEqual([])
    expect(reply.reply).toContain('flight time')
  })
})
