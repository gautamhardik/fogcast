/**
 * The airport switch in the header. Closed, it names the airport every screen is showing; open,
 * it is a small departure board of the fog belt: each airport with its highest dense-fog risk
 * in the next 24 hours, so the list itself tells you where the fog is tonight.
 */
import { tr } from '../lib/i18n'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState } from 'react'
import { useForecast } from '../lib/forecastStore'
import { BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import type { Airport } from '../lib/types'
import { cx } from './cx'
import { CheckIcon } from './icons'

function riskColor(airport: Airport): string {
  return airport.peak_24h === null ? 'var(--color-mist-400)' : BAND_COLOR[riskBand(airport.peak_24h)]
}

export function AirportPicker() {
  const { airport, airports, selectAirport } = useForecast()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // With one airport there is nothing to switch between: show its name and stop there.
  if (airports.length < 2) {
    return (
      <span className="text-xs text-mist-300">
        {airport.city} {airport.iata}
      </span>
    )
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Airport: ${airport.city}. Change airport`}
        onClick={() => setOpen((value) => !value)}
        className="group inline-flex min-h-10 items-center gap-2 rounded-full border border-mist-50/12 bg-night-900/55 py-1.5 pl-3 pr-2.5 text-sm font-medium text-mist-50 backdrop-blur-xl transition-colors duration-300 hover:border-mist-50/30"
      >
        <span className="h-2 w-2 rounded-full" style={{ background: riskColor(airport) }} />
        <span>{airport.city}</span>
        <span className="text-xs tracking-wider text-mist-300">{airport.iata}</span>
        <svg
          viewBox="0 0 12 12"
          width="12"
          height="12"
          aria-hidden="true"
          className={cx('text-mist-300 transition-transform duration-300', open && 'rotate-180')}
        >
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={listId}
            role="listbox"
            aria-label="Airports, with the highest fog risk in the next 24 hours"
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="absolute left-0 top-[calc(100%+0.5rem)] z-50 w-64 origin-top-left rounded-3xl border border-mist-50/12 bg-night-900/90 p-1.5 shadow-2xl shadow-night-950/60 backdrop-blur-2xl"
          >
            <p className="eyebrow flex justify-between px-3 pb-1.5 pt-2 text-mist-300">
              <span>Airport</span>
              <span>{tr('Fog risk · 24 h')}</span>
            </p>
            {airports.map((item, index) => {
              const active = item.code === airport.code
              return (
                <motion.button
                  key={item.code}
                  type="button"
                  role="option"
                  aria-selected={active}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.03 * index, duration: 0.25 }}
                  onClick={() => {
                    selectAirport(item.code)
                    setOpen(false)
                  }}
                  className={cx(
                    'flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-3 text-left text-sm transition-colors duration-200',
                    active ? 'bg-mist-50/10 text-mist-50' : 'text-mist-100 hover:bg-mist-50/6',
                  )}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: riskColor(item) }} />
                  <span className="flex-1 font-medium">{item.city}</span>
                  <span className="text-[11px] tracking-wider text-mist-300">{item.iata}</span>
                  <span className="figure w-11 text-right text-[15px]" style={{ color: riskColor(item) }}>
                    {item.peak_24h === null ? '–' : fmtPercent(item.peak_24h)}
                  </span>
                  <CheckIcon width={14} height={14} className={cx('shrink-0', active ? 'text-mist-50' : 'invisible')} />
                </motion.button>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
