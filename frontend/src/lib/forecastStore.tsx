/** Loads the forecast and observations once for all screens and keeps them fresh. */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, ApiError } from './api'
import { hoursFromItem, type HourRisk } from './trip'
import type { Forecast, Observation } from './types'

const REFRESH_MS = 5 * 60_000
export const STALE_AFTER_MIN = 90

export interface ForecastState {
  forecast: Forecast | null
  hours: HourRisk[]
  observations: Observation[]
  loading: boolean
  error: string | null
  reload: () => void
}

const ForecastContext = createContext<ForecastState | null>(null)

export function ForecastProvider({ children }: { children: ReactNode }) {
  const [forecast, setForecast] = useState<Forecast | null>(null)
  const [observations, setObservations] = useState<Observation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let live = true
    const load = () => {
      // Observations are a nice-to-have: the forecast still shows if they fail.
      Promise.all([api.forecast(), api.observations().catch(() => [] as Observation[])])
        .then(([nextForecast, nextObservations]) => {
          if (!live) return
          setForecast(nextForecast)
          setObservations(nextObservations)
          setError(null)
        })
        .catch((err: unknown) => {
          if (!live) return
          setError(
            err instanceof ApiError && err.kind === 'unavailable'
              ? 'No forecast has been published yet. Please check back in a few minutes.'
              : err instanceof Error
                ? err.message
                : 'Could not load the forecast.',
          )
        })
        .finally(() => {
          if (live) setLoading(false)
        })
    }
    load()
    const id = setInterval(load, REFRESH_MS)
    const onVisible = () => {
      if (!document.hidden) load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshKey])

  const value = useMemo<ForecastState>(
    () => ({
      forecast,
      hours: forecast ? hoursFromItem(forecast) : [],
      observations,
      loading,
      error,
      reload: () => {
        setLoading(true)
        setRefreshKey((key) => key + 1)
      },
    }),
    [forecast, observations, loading, error],
  )
  return <ForecastContext.Provider value={value}>{children}</ForecastContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useForecast(): ForecastState {
  const state = useContext(ForecastContext)
  if (!state) throw new Error('useForecast must be used inside ForecastProvider')
  return state
}

/** Minutes since the forecast was generated, measured now rather than at fetch time. */
// eslint-disable-next-line react-refresh/only-export-components
export function forecastAgeMinutes(forecast: Forecast, now: Date): number {
  const generated = new Date(forecast.generated_at).getTime()
  if (Number.isNaN(generated)) return forecast.age_minutes
  return Math.max(0, (now.getTime() - generated) / 60_000)
}
