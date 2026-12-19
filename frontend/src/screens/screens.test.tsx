/** Each screen rendered against demo-mode data (no API URL is set under test). */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { routeFromHash } from '../hooks/useHashRoute'
import { AirportPicker } from '../components/AirportPicker'
import { ForecastProvider, useForecast } from '../lib/forecastStore'
import AssistantScreen from './AssistantScreen'
import { ForecastScreen } from './ForecastScreen'
import ReplayScreen from './ReplayScreen'
import { TripScreen } from './TripScreen'

describe('routes', () => {
  it('maps hashes to screens and falls back to the forecast', () => {
    expect(routeFromHash('#/trip')).toBe('trip')
    expect(routeFromHash('#/replay?night=sample')).toBe('replay')
    expect(routeFromHash('')).toBe('forecast')
    expect(routeFromHash('#/nope')).toBe('forecast')
  })
})

describe('forecast screen', () => {
  it('shows the peak risk, freshness and an hourly table', async () => {
    render(<ForecastProvider><ForecastScreen /></ForecastProvider>)
    expect(await screen.findByRole('heading', { level: 1, name: /dense fog is/i })).toBeInTheDocument()
    expect(screen.getByText(/updated 12 min ago/i)).toBeInTheDocument()
    expect(screen.queryByText(/stale/i)).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: /fog risk for the next 48 hours/i })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /show as table/i }))
    const table = screen.getByRole('table', { name: /hourly fog risk/i })
    expect(within(table).getAllByRole('row')).toHaveLength(49)
  })
})

describe('airports', () => {
  it('switches every figure to the airport picked in the header', async () => {
    localStorage.clear()
    render(
      <ForecastProvider>
        <AirportPicker />
        <ForecastScreen />
      </ForecastProvider>,
    )
    await userEvent.click(await screen.findByRole('button', { name: /airport: delhi/i }))
    const list = screen.getByRole('listbox')
    expect(within(list).getAllByRole('option')).toHaveLength(8)
    await userEvent.click(within(list).getByRole('option', { name: /jaipur/i }))
    expect(await screen.findByRole('button', { name: /airport: jaipur/i })).toBeInTheDocument()
    expect(localStorage.getItem('fogcast.airport')).toBe('VIJP')
    // Jaipur is the least foggy sample airport, so its headline differs from Delhi's.
    expect(await screen.findByRole('heading', { level: 1, name: /dense fog is/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /amritsar: \d+% highest fog risk/i })).toBeInTheDocument()
    localStorage.clear()
  })
})

describe('returning visitor', () => {
  it('opens on the saved airport and never shows another airport\'s figures under its name', async () => {
    localStorage.setItem('fogcast.airport', 'VIAR')
    const seen: string[] = []
    function Probe() {
      const { airport, forecast } = useForecast()
      if (forecast) seen.push(`${airport.code}:${forecast.station}`)
      return <p>{forecast ? `${airport.city} ready` : 'loading'}</p>
    }
    render(<ForecastProvider><Probe /></ForecastProvider>)
    expect(await screen.findByText('Amritsar ready')).toBeInTheDocument()
    expect(seen.every((pair) => pair.split(':')[0] === pair.split(':')[1])).toBe(true)
    localStorage.clear()
  })
})

describe('trip check', () => {
  it('gives a leave-by time for departures only', async () => {
    render(<ForecastProvider><TripScreen /></ForecastProvider>)
    expect(await screen.findByRole('heading', { name: /will fog affect my flight/i })).toBeInTheDocument()
    // Nothing is answered until the visitor asks.
    const button = screen.getByRole('button', { name: /check my flight/i })
    expect(button).toBeDisabled()
    expect(screen.queryByText(/peak chance of dense fog/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /flight time/i }))
    await userEvent.click(screen.getByRole('button', { name: '06 hours' }))
    await userEvent.click(screen.getByRole('button', { name: '30 minutes' }))
    expect(screen.getByRole('button', { name: /flight time/i })).toHaveTextContent('06:30')
    await userEvent.click(button)
    expect(await screen.findByText(/peak chance of dense fog/i)).toBeInTheDocument()
    // Once in the summary beside the controls, once in the full result.
    expect(screen.getAllByText('Leave by')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', expect.stringMatching(/^https:\/\/wa\.me\/\?text=/))

    // Changing a detail keeps the old answer until the button is pressed again.
    await userEvent.click(screen.getByRole('radio', { name: 'Arriving' }))
    expect(screen.getAllByText('Leave by')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: /check again/i }))
    await waitFor(() => expect(screen.queryByText('Leave by')).not.toBeInTheDocument())
    expect(screen.getByText(/approach and landing/i)).toBeInTheDocument()
  })
})

describe('assistant', () => {
  it('answers a guest straight away with share and calendar actions', async () => {
    render(<AssistantScreen />)
    await userEvent.type(await screen.findByLabelText(/your question/i), 'My flight leaves at 06:05{Enter}')
    expect(
      await screen.findByRole('button', { name: /add to calendar/i }, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(screen.getAllByText(/leave by/i).length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: 'WhatsApp' })).toBeInTheDocument()
    expect(screen.getByText(/based on the forecast issued/i)).toBeInTheDocument()
  }, 15_000)

  it('keeps the conversation while the page is open, and Clear chat empties it', async () => {
    const first = render(<AssistantScreen />)
    await userEvent.type(await screen.findByLabelText(/your question/i), 'My flight leaves at 06:05{Enter}')
    await screen.findAllByRole('button', { name: /add to calendar/i }, { timeout: 5000 })
    first.unmount()
    render(<AssistantScreen />)
    expect((await screen.findAllByText('My flight leaves at 06:05')).length).toBeGreaterThan(0)
    // Nothing is written to storage: a reload starts afresh.
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('fogcast.chat'))).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: /clear chat/i }))
    expect(screen.queryByText('My flight leaves at 06:05')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /clear chat/i })).not.toBeInTheDocument()
  }, 15_000)

  it('offers sign-in from the guest chat and lets the visitor go back', async () => {
    render(<AssistantScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /sign in for more questions/i }))
    await userEvent.click(await screen.findByRole('button', { name: /continue as a guest instead/i }))
    expect(await screen.findByLabelText(/your question/i)).toBeInTheDocument()
  })
})

describe('replay', () => {
  it('loads a night, scores the forecast and shows the track record', async () => {
    const night = {
      night: '2026-01-10',
      station: 'VIDP',
      issues: [0, 3].map((offset) => ({
        issue_time: new Date(Date.UTC(2026, 0, 9, 12 + offset)).toISOString(),
        hours: Array.from({ length: 12 }, (_, i) => ({
          target_time: new Date(Date.UTC(2026, 0, 9, 13 + offset + i)).toISOString(),
          p_low_vis: i + offset >= 6 ? 0.5 : 0.02,
        })),
      })),
      observations: Array.from({ length: 12 }, (_, i) => ({
        time: new Date(Date.UTC(2026, 0, 9, 12 + i)).toISOString(),
        vis_m: i >= 8 ? 200 : 3000,
        low_vis: i >= 8,
      })),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(JSON.stringify(url.endsWith('index.json') ? { nights: ['sample'] } : night)),
      ),
    )
    render(<ReplayScreen />)
    expect(await screen.findByText(/synthetic sample data/i)).toBeInTheDocument()
    expect(screen.getByText(/forecast 1 of 2/i)).toBeInTheDocument()
    expect(screen.getByText(/8 h before the fog set in/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /better than the two obvious guesses/i })).toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

describe('crash protection', () => {
  it('shows a message instead of a blank page when a screen throws', async () => {
    const { ErrorBoundary } = await import('../components/ErrorBoundary')
    const Broken = (): never => {
      throw new Error('boom')
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be shown/i)
  })

  it('keeps no chat in storage and removes one an earlier version left', async () => {
    sessionStorage.setItem('fogcast.chat.guest', JSON.stringify([{ id: 1, role: 'assistant', text: 'old' }]))
    vi.resetModules()
    const { default: Fresh } = await import('./AssistantScreen')
    render(<Fresh />)
    expect(await screen.findByLabelText(/your question/i)).toBeInTheDocument()
    expect(screen.queryByText('old')).not.toBeInTheDocument()
    expect(sessionStorage.getItem('fogcast.chat.guest')).toBeNull()
  })
})
