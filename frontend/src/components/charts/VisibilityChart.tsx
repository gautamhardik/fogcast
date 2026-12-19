/** Observed visibility over time on a log scale, with the 550 m dense-fog line. */
import { curveMonotoneX } from '@visx/curve'
import { scaleLog, scaleTime } from '@visx/scale'
import { LinePath } from '@visx/shape'
import { useElementWidth } from '../../hooks/useElementWidth'
import { BAND_COLOR, LOW_VIS_M } from '../../lib/risk'
import { dayLabel } from './days'
import { fmtIstClock, fmtIstDay, fromIst, HOUR_MS, istParts } from '../../lib/time'

export interface VisibilityPoint {
  time: Date
  visM: number
}

const MARGIN = { top: 26, right: 14, bottom: 30, left: 46 }

function fmtVis(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(metres % 1000 === 0 ? 0 : 1)} km` : `${metres} m`
}

export function VisibilityChart({
  points,
  label,
  height = 190,
  domain,
  cursor,
}: {
  points: VisibilityPoint[]
  label: string
  height?: number
  domain?: [Date, Date]
  /** A moving time marker (the replay position). */
  cursor?: Date
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || !last) return null
  const start = domain?.[0] ?? first.time
  const end = domain?.[1] ?? last.time
  const innerW = Math.max(10, width - MARGIN.left - MARGIN.right)
  const innerH = height - MARGIN.top - MARGIN.bottom
  const x = scaleTime({ domain: [start, end], range: [0, innerW] })
  const y = scaleLog({ domain: [40, 8000], range: [innerH, 0], clamp: true })
  const lowest = points.reduce((b, p) => (p.visM < b.visM ? p : b))
  const fogCount = points.filter((p) => p.visM < LOW_VIS_M).length
  const p0 = istParts(start)
  const midnights: Date[] = []
  for (let t = fromIst(p0.year, p0.month, p0.day).getTime(); t <= end.getTime(); t += 24 * HOUR_MS) {
    if (t >= start.getTime()) midnights.push(new Date(t))
  }
  const summary =
    `${label}. Lowest visibility ${fmtVis(lowest.visM)} at ${fmtIstClock(lowest.time)} IST on ` +
    `${fmtIstDay(lowest.time)}. ${fogCount} of ${points.length} hours were below ${LOW_VIS_M} metres.`

  return (
    <div ref={ref} className="relative w-full min-w-0" style={{ height }} role="img" aria-label={summary}>
      <svg width={width} height={height} aria-hidden="true" className="absolute left-0 top-0 overflow-visible">
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          <rect x="0" y={y(LOW_VIS_M)} width={innerW} height={innerH - y(LOW_VIS_M)} fill={BAND_COLOR.high} opacity="0.1" />
          {[100, 1000, 5000].map((tick) => (
            <g key={tick} transform={`translate(0,${y(tick)})`}>
              <line x2={innerW} stroke="#fff" strokeOpacity="0.08" />
              <text x={-10} dy="0.32em" textAnchor="end" className="fill-mist-300 text-[11px]">
                {fmtVis(tick)}
              </text>
            </g>
          ))}
          <g transform={`translate(0,${y(LOW_VIS_M)})`}>
            <line x2={innerW} stroke={BAND_COLOR.high} strokeOpacity="0.7" strokeDasharray="3 6" />
            <text x={-10} dy="0.32em" textAnchor="end" className="text-[11px] font-semibold" fill={BAND_COLOR.high}>
              550 m
            </text>
          </g>
          {midnights.map((tick) => (
            <g key={tick.getTime()} transform={`translate(${x(tick)},0)`}>
              <line y1={-12} y2={innerH} stroke="#fff" strokeOpacity="0.16" />
              {x(tick) < innerW - 70 && (
                <text x={8} y={-8} className="fill-mist-200 text-[11px] font-semibold">
                  {dayLabel(tick, midnights, x)}
                </text>
              )}
            </g>
          ))}
          <LinePath
            data={points}
            x={(d) => x(d.time)}
            y={(d) => y(d.visM)}
            curve={curveMonotoneX}
            stroke="#cbc9c3"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {points
            .filter((p) => p.visM < LOW_VIS_M)
            .map((p) => (
              <circle key={p.time.getTime()} cx={x(p.time)} cy={y(p.visM)} r="3.5" fill={BAND_COLOR.high} />
            ))}
          {cursor && x(cursor) >= 0 && x(cursor) <= innerW && (
            <line
              y1={-4}
              y2={innerH}
              stroke="#f5c265"
              strokeDasharray="2 4"
              style={{ transform: `translateX(${x(cursor)}px)`, transition: 'transform 700ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          )}
          <text x={0} y={innerH + 22} className="fill-mist-300 text-[11px]">
            {fmtIstClock(start)}
          </text>
          <text x={innerW} y={innerH + 22} textAnchor="end" className="fill-mist-300 text-[11px]">
            {fmtIstClock(end)} IST
          </text>
        </g>
      </svg>
    </div>
  )
}
