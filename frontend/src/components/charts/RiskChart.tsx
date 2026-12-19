/**
 * Hourly fog-probability chart. The line and fill change colour as they cross the low /
 * moderate / high thresholds. It works with a pointer, touch and the keyboard, and exposes a
 * text summary for screen readers.
 */
import { curveMonotoneX } from '@visx/curve'
import { scaleLinear, scaleTime } from '@visx/scale'
import { AreaClosed, LinePath } from '@visx/shape'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useElementWidth } from '../../hooks/useElementWidth'
import { BAND_COLOR, BAND_LABEL, fmtPercent, HIGH_MIN, LOW_MAX, riskBand } from '../../lib/risk'
import { dayLabel } from './days'
import { fmtIst, fmtIstClock, fromIst, HOUR_MS, istParts } from '../../lib/time'
import type { HourRisk } from '../../lib/trip'

export interface RiskChartProps {
  hours: HourRisk[]
  /** Accessible name, e.g. "Fog risk for the next 48 hours". */
  label: string
  height?: number
  /** Time range to draw; defaults to the span of `hours`. */
  domain?: [Date, Date]
  /** A fainter comparison line (for example the previous forecast). */
  ghost?: HourRisk[]
  /** Hours when dense fog was actually observed, drawn as vertical bands. */
  fogHours?: Date[]
  /** A highlighted time span, e.g. the window around a flight. */
  highlight?: { start: Date; end: Date; label: string }
  /** A vertical marker such as "now" or the forecast issue time. */
  marker?: { time: Date; label: string }
  showPeak?: boolean
  /** Draw the line in when it first appears. */
  animateIn?: boolean
  /** Called with the index of the hour being inspected, or null when none is. */
  onActiveChange?: (index: number | null) => void
}

const MARGIN = { top: 40, right: 16, bottom: 36, left: 40 }

function istTicks(start: Date, end: Date, stepHours: number): Date[] {
  const p = istParts(start)
  const ticks: Date[] = []
  let cursor = fromIst(p.year, p.month, p.day, Math.floor(p.hour / stepHours) * stepHours)
  while (cursor.getTime() <= end.getTime()) {
    if (cursor.getTime() >= start.getTime()) ticks.push(cursor)
    cursor = new Date(cursor.getTime() + stepHours * HOUR_MS)
  }
  return ticks
}

export function RiskChart({
  hours,
  label,
  height = 300,
  domain,
  ghost,
  fogHours,
  highlight,
  marker,
  showPeak = true,
  animateIn = true,
  onActiveChange,
}: RiskChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  useEffect(() => {
    onActiveChange?.(active)
  }, [active, onActiveChange])
  const reduced = useReducedMotion() ?? false
  const uid = useId().replace(/:/g, '')

  const first = hours[0]
  const last = hours[hours.length - 1]
  const startMs = (domain?.[0] ?? first?.time)?.getTime() ?? 0
  const endMs = (domain?.[1] ?? last?.time)?.getTime() ?? HOUR_MS
  const innerW = Math.max(10, width - MARGIN.left - MARGIN.right)
  const innerH = height - MARGIN.top - MARGIN.bottom

  const peak = useMemo(
    () => (hours.length ? hours.reduce((b, h) => (h.probability > b.probability ? h : b)) : null),
    [hours],
  )
  const top = Math.min(1, Math.max(0.5, Math.ceil(((peak?.probability ?? 0) + 0.08) * 10) / 10))
  const x = useMemo(
    () => scaleTime({ domain: [new Date(startMs), new Date(endMs)], range: [0, innerW] }),
    [startMs, endMs, innerW],
  )
  const y = useMemo(() => scaleLinear({ domain: [0, top], range: [innerH, 0] }), [top, innerH])

  if (!first || !last || !peak) return null

  const start = new Date(startMs)
  const end = new Date(endMs)
  const compact = width < 520
  const ticks = istTicks(start, end, compact ? 12 : 6)
  const midnights = istTicks(start, end, 24)
  const yTicks = [0, LOW_MAX, HIGH_MIN, ...[0.5, 0.7, 0.9].filter((t) => t <= top)]
  const stop = (value: number) => `${Math.min(100, (value / top) * 100)}%`
  const activeHour = active === null ? null : (hours[active] ?? null)

  function nearest(clientX: number, target: Element): number {
    const box = target.getBoundingClientRect()
    const time = x.invert(clientX - box.left - MARGIN.left).getTime()
    let best = 0
    let bestGap = Infinity
    hours.forEach((h, i) => {
      const gap = Math.abs(h.time.getTime() - time)
      if (gap < bestGap) {
        best = i
        bestGap = gap
      }
    })
    return best
  }
  function onPointer(event: PointerEvent<SVGSVGElement>) {
    setActive(nearest(event.clientX, event.currentTarget))
  }
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const current = active ?? hours.indexOf(peak as HourRisk)
    const moves: Record<string, number> = {
      ArrowRight: current + 1,
      ArrowLeft: current - 1,
      Home: 0,
      End: hours.length - 1,
    }
    if (event.key === 'Escape') {
      setActive(null)
      return
    }
    const next = moves[event.key]
    if (next === undefined) return
    event.preventDefault()
    setActive(Math.min(hours.length - 1, Math.max(0, next)))
  }

  const summary =
    `${label}. Peak ${fmtPercent(peak.probability)} at ${fmtIst(peak.time)}, ` +
    `${BAND_LABEL[riskBand(peak.probability)].toLowerCase()} risk. ` +
    `Use the left and right arrow keys to read each hour.`
  const tooltipLeft = activeHour
    ? Math.min(width - 96, Math.max(96, MARGIN.left + x(activeHour.time)))
    : 0

  return (
    <div
      ref={ref}
      className="relative w-full min-w-0 select-none rounded-2xl outline-offset-4"
      style={{ height }}
      tabIndex={0}
      role="group"
      aria-label={summary}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
    >
      <svg
        width={width}
        height={height}
        role="img"
        aria-hidden="true"
        className="absolute left-0 top-0 touch-pan-y overflow-visible"
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onPointerLeave={() => setActive(null)}
      >
        <defs>
          <linearGradient id={`${uid}-stroke`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={innerH} y2="0">
            <stop offset="0%" stopColor={BAND_COLOR.low} />
            <stop offset={stop(LOW_MAX * 0.85)} stopColor={BAND_COLOR.low} />
            <stop offset={stop(LOW_MAX * 1.25)} stopColor={BAND_COLOR.moderate} />
            <stop offset={stop(HIGH_MIN * 0.9)} stopColor={BAND_COLOR.moderate} />
            <stop offset={stop(HIGH_MIN * 1.12)} stopColor={BAND_COLOR.high} />
            <stop offset="100%" stopColor={BAND_COLOR.high} />
          </linearGradient>
          <linearGradient id={`${uid}-fill`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={innerH} y2="0">
            <stop offset="0%" stopColor={BAND_COLOR.low} stopOpacity="0.02" />
            <stop offset={stop(LOW_MAX)} stopColor={BAND_COLOR.low} stopOpacity="0.2" />
            <stop offset={stop(HIGH_MIN * 0.9)} stopColor={BAND_COLOR.moderate} stopOpacity="0.3" />
            <stop offset={stop(HIGH_MIN * 1.3)} stopColor={BAND_COLOR.high} stopOpacity="0.45" />
            <stop offset="100%" stopColor={BAND_COLOR.high} stopOpacity="0.6" />
          </linearGradient>
          <filter id={`${uid}-glow`} x="-10%" y="-40%" width="120%" height="180%">
            <feGaussianBlur stdDeviation="5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <clipPath id={`${uid}-clip`}>
            <rect x="0" y="-12" width={innerW} height={innerH + 14} />
          </clipPath>
        </defs>

        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          {/* Threshold zones */}
          <rect x="0" y={y(top)} width={innerW} height={Math.max(0, y(HIGH_MIN) - y(top))} fill={BAND_COLOR.high} opacity="0.05" />
          <rect x="0" y={y(HIGH_MIN)} width={innerW} height={y(LOW_MAX) - y(HIGH_MIN)} fill={BAND_COLOR.moderate} opacity="0.035" />

          {yTicks.map((tick) => (
            <g key={tick} transform={`translate(0,${y(tick)})`}>
              <line
                x2={innerW}
                stroke={tick === HIGH_MIN ? BAND_COLOR.high : tick === LOW_MAX ? BAND_COLOR.moderate : '#fff'}
                strokeOpacity={tick === HIGH_MIN || tick === LOW_MAX ? 0.45 : 0.08}
                strokeDasharray={tick === HIGH_MIN || tick === LOW_MAX ? '3 6' : undefined}
              />
              <text x={-10} dy="0.32em" textAnchor="end" className="fill-mist-300 text-[11px]">
                {Math.round(tick * 100)}%
              </text>
            </g>
          ))}
          {!compact && (
            <>
              <text x={innerW - 4} y={y(HIGH_MIN) - 7} textAnchor="end" className="text-[10px] font-semibold tracking-[0.14em]" fill={BAND_COLOR.high} opacity="0.85">
                HIGH
              </text>
              <text x={innerW - 4} y={y(LOW_MAX) - 7} textAnchor="end" className="text-[10px] font-semibold tracking-[0.14em]" fill={BAND_COLOR.moderate} opacity="0.85">
                MODERATE
              </text>
            </>
          )}

          {/* Days and hours */}
          {midnights.map((tick) => (
            <g key={`d${tick.getTime()}`} transform={`translate(${x(tick)},0)`}>
              <line y1={-18} y2={innerH} stroke="#fff" strokeOpacity="0.16" />
              {x(tick) < innerW - 70 && (
                <text x={8} y={-12} className="fill-mist-200 text-[11px] font-semibold">
                  {dayLabel(tick, midnights, x)}
                </text>
              )}
            </g>
          ))}
          {ticks.map((tick) => (
            <text key={tick.getTime()} x={x(tick)} y={innerH + 22} textAnchor="middle" className="fill-mist-300 text-[11px]">
              {fmtIstClock(tick)}
            </text>
          ))}

          {/* Observed dense fog */}
          {fogHours?.map((time) => {
            const left = Math.max(0, x(new Date(time.getTime() - HOUR_MS / 2)))
            const right = Math.min(innerW, x(new Date(time.getTime() + HOUR_MS / 2)))
            return right > left ? (
              <rect key={time.getTime()} x={left} y={0} width={right - left} height={innerH} fill="#f5f2eb" opacity="0.2" />
            ) : null
          })}

          {highlight && (
            <g>
              <rect
                x={Math.max(0, x(highlight.start))}
                y={-6}
                width={Math.max(2, Math.min(innerW, x(highlight.end)) - Math.max(0, x(highlight.start)))}
                height={innerH + 6}
                rx="8"
                fill="#f3b27c"
                opacity="0.1"
                stroke="#f3b27c"
                strokeOpacity="0.9"
              />
              <text x={(x(highlight.start) + x(highlight.end)) / 2} y={-24} textAnchor="middle" className="fill-runway text-[11px] font-semibold">
                {highlight.label}
              </text>
            </g>
          )}

          <g clipPath={`url(#${uid}-clip)`}>
            {ghost && ghost.length > 1 && (
              <LinePath
                data={ghost}
                x={(d) => x(d.time)}
                y={(d) => y(d.probability)}
                curve={curveMonotoneX}
                stroke="#fff"
                strokeOpacity="0.28"
                strokeWidth="1.5"
                strokeDasharray="2 5"
              />
            )}
            <AreaClosed
              data={hours}
              x={(d) => x(d.time)}
              y={(d) => y(d.probability)}
              yScale={y}
              curve={curveMonotoneX}
              fill={`url(#${uid}-fill)`}
            />
            <LinePath data={hours} x={(d) => x(d.time)} y={(d) => y(d.probability)} curve={curveMonotoneX}>
              {({ path }) => (
                <motion.path
                  d={path(hours) ?? ''}
                  fill="none"
                  stroke={`url(#${uid}-stroke)`}
                  strokeWidth="3"
                  strokeLinecap="round"
                  filter={`url(#${uid}-glow)`}
                  initial={animateIn && !reduced ? { pathLength: 0, opacity: 0 } : false}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 2.2, ease: [0.22, 1, 0.36, 1], delay: 0.35 }}
                />
              )}
            </LinePath>
          </g>

          {marker && x(marker.time) >= 0 && x(marker.time) <= innerW && (
            // Positioned with a CSS transform so the marker glides when its time changes.
            <g style={{ transform: `translateX(${x(marker.time)}px)`, transition: 'transform 700ms cubic-bezier(0.22, 1, 0.36, 1)' }}>
              {/* Its label sits on its own line above the day names, which it would otherwise
                  cover on a narrow chart. */}
              <line y1={-24} y2={innerH} stroke="#f5c265" strokeOpacity="0.9" strokeDasharray="2 4" />
              <text y={-29} textAnchor="middle" className="fill-beacon text-[10px] font-semibold tracking-[0.14em]">
                {marker.label}
              </text>
            </g>
          )}

          {showPeak && !activeHour && (
            <g transform={`translate(${x(peak.time)},${y(peak.probability)})`}>
              <circle r="11" fill={BAND_COLOR[riskBand(peak.probability)]} opacity="0.25" className="animate-pulse-soft [transform-box:fill-box] [transform-origin:center]" />
              <circle r="4.5" fill={BAND_COLOR[riskBand(peak.probability)]} stroke="#080b1e" strokeWidth="2" />
            </g>
          )}

          {activeHour && (
            <g transform={`translate(${x(activeHour.time)},0)`}>
              <line y1={0} y2={innerH} stroke="#fff" strokeOpacity="0.5" />
              <circle cy={y(activeHour.probability)} r="6" fill={BAND_COLOR[riskBand(activeHour.probability)]} stroke="#fff" strokeWidth="2" />
            </g>
          )}
        </g>
      </svg>

      {activeHour && (
        <div
          className="glass pointer-events-none absolute top-0 z-10 w-44 -translate-x-1/2 rounded-2xl px-3 py-2 text-center"
          style={{ left: tooltipLeft }}
        >
          <div className="text-xs text-mist-300">{fmtIst(activeHour.time)}</div>
          <div className="text-lg font-semibold" style={{ color: BAND_COLOR[riskBand(activeHour.probability)] }}>
            {fmtPercent(activeHour.probability)}
            <span className="ml-1.5 text-xs font-medium text-mist-200">
              {BAND_LABEL[riskBand(activeHour.probability)].toLowerCase()}
            </span>
          </div>
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {activeHour
          ? `${fmtIst(activeHour.time)}: ${fmtPercent(activeHour.probability)}, ${BAND_LABEL[riskBand(activeHour.probability)].toLowerCase()} risk`
          : ''}
      </div>
    </div>
  )
}
