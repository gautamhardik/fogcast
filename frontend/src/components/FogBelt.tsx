/**
 * The fog belt at a glance: every airport Fogcast covers, placed by longitude and latitude
 * across the north Indian plain, each sized and coloured by its highest dense-fog risk in the
 * next 24 hours. Picking one switches the whole app to that airport.
 */
import { tr } from '../lib/i18n'
import { motion, useReducedMotion } from 'motion/react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useForecast } from '../lib/forecastStore'
import { BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import type { Airport } from '../lib/types'
import { cx } from './cx'
import { Card } from './ui'

/** Map window in degrees; the plain runs from Punjab in the west to Assam in the east. */
const WEST = 73
const EAST = 93.2
const NORTH = 33
const SOUTH = 21

const xOf = (lon: number): number => ((lon - WEST) / (EAST - WEST)) * 100
const yOf = (lat: number): number => ((NORTH - lat) / (NORTH - SOUTH)) * 100

/** Labels sit above their dot unless that would run into a neighbour. */
const LABEL_BELOW = new Set(['VIJP', 'VEBN', 'VECC'])

function colorOf(airport: Airport): string {
  return airport.peak_24h === null ? '#9aa0ba' : BAND_COLOR[riskBand(airport.peak_24h)]
}

export function FogBelt({ index = 0 }: { index?: number }) {
  const { airport, airports, selectAirport } = useForecast()
  const reduced = useReducedMotion() ?? false
  // On a phone the airports sit close together, so dots and halos are drawn smaller.
  const compact = useMediaQuery('(max-width: 639px)')
  if (airports.length < 2) return null

  const byLon = [...airports].sort((a, b) => a.lon - b.lon)
  const path = byLon.map((a, i) => `${i === 0 ? 'M' : 'L'}${xOf(a.lon).toFixed(1)} ${yOf(a.lat).toFixed(1)}`).join(' ')
  const worst = airports.reduce((top, a) => ((a.peak_24h ?? 0) > (top.peak_24h ?? 0) ? a : top))

  return (
    <Card index={index} aria-labelledby="belt-heading" className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="belt-heading" className="text-xl font-semibold">
          {tr('Across the fog belt')}
        </h2>
        <p className="text-sm text-mist-300">
          {tr('Next 24 hours · foggiest:')}{' '}
          <span className="font-medium" style={{ color: colorOf(worst) }}>
            {worst.city}
          </span>
        </p>
      </div>

      <div className="relative mt-12 aspect-[1/1] w-full sm:mt-6 sm:aspect-[5/2]">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
          <defs>
            <linearGradient id="belt-line" x1="0" x2="1" y1="0" y2="0">
              {byLon.map((a, i) => (
                <stop key={a.code} offset={byLon.length > 1 ? i / (byLon.length - 1) : 0} stopColor={colorOf(a)} />
              ))}
            </linearGradient>
          </defs>
          <motion.path
            d={path}
            fill="none"
            stroke="url(#belt-line)"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="0.5 2.2"
            vectorEffect="non-scaling-stroke"
            opacity={0.55}
            initial={reduced ? false : { pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 2.2, ease: [0.22, 1, 0.36, 1] }}
          />
        </svg>

        {airports.map((item, i) => {
          const active = item.code === airport.code
          const color = colorOf(item)
          const risk = item.peak_24h ?? 0
          const size = compact ? 9 + 12 * risk : 12 + 22 * risk
          const halo = size * (compact ? 1.9 : 2.4)
          const below = LABEL_BELOW.has(item.code)
          return (
            <motion.button
              key={item.code}
              type="button"
              aria-pressed={active}
              aria-label={`${item.city}: ${item.peak_24h === null ? 'no forecast' : `${fmtPercent(item.peak_24h)} highest fog risk in the next 24 hours`}. Show this airport`}
              onClick={() => selectAirport(item.code)}
              initial={reduced ? false : { opacity: 0, scale: 0.4 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true }}
              transition={{ delay: 0.25 + 0.09 * i, type: 'spring', stiffness: 220, damping: 18 }}
              whileHover={{ scale: 1.12 }}
              whileTap={{ scale: 0.94 }}
              style={{ left: `${xOf(item.lon)}%`, top: `${yOf(item.lat)}%` }}
              className="group/dot absolute z-10 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full"
            >
              {/* Soft halo: wider and brighter the foggier the airport. */}
              <span
                aria-hidden="true"
                className={cx('absolute rounded-full blur-md', risk >= 0.3 && !reduced && 'animate-pulse-soft')}
                style={{ width: halo, height: halo, background: color, opacity: 0.16 + 0.3 * risk }}
              />
              <span
                aria-hidden="true"
                className="absolute rounded-full transition-shadow duration-300"
                style={{
                  width: size,
                  height: size,
                  background: color,
                  boxShadow: active ? `0 0 0 3px rgb(10 14 36), 0 0 0 5px ${color}` : 'none',
                }}
              />
              <span
                className={cx(
                  'pointer-events-none absolute left-1/2 flex -translate-x-1/2 flex-col items-center whitespace-nowrap leading-tight',
                  below ? 'top-[calc(50%+0.8rem)] sm:top-[calc(50%+1.1rem)]' : 'bottom-[calc(50%+0.8rem)] sm:bottom-[calc(50%+1.1rem)]',
                )}
              >
                <span className={cx('text-[11px] font-medium sm:text-xs', active ? 'text-mist-50' : 'text-mist-200 group-hover/dot:text-mist-50')}>
                  {item.city}
                </span>
                <span className="figure text-[13px] sm:text-sm" style={{ color }}>
                  {item.peak_24h === null ? '–' : fmtPercent(item.peak_24h)}
                </span>
              </span>
            </motion.button>
          )
        })}
      </div>
    </Card>
  )
}
