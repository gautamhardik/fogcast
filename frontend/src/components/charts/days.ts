import { fmtIstDay } from '../../lib/time'

/**
 * The label for a day on a chart's time axis. When the days are packed close together, as on
 * a phone, they drop the month ("Wed 22") so neighbouring labels do not run into each other.
 */
export function dayLabel(tick: Date, midnights: Date[], x: (time: Date) => number): string {
  const [a, b] = midnights
  const gap = a && b ? x(b) - x(a) : Infinity
  const full = fmtIstDay(tick)
  return gap < 100 ? full.replace(/ [A-Za-z]+$/, '') : full
}
