import { tr } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { routeHref } from '../hooks/useHashRoute'
import { useNow } from '../hooks/useNow'
import { useForecast } from '../lib/forecastStore'
import { BAND_COLOR, BAND_LABEL, fmtPercent } from '../lib/risk'
import { disablePush, pushAvailable } from '../lib/push'
import { fmtDuration, fmtIst, fmtIstClock } from '../lib/time'
import { isOver, loadWatch, markSeen, saveWatch, useWatch, watchStatus } from '../lib/watch'
import { linkButtonClass } from './ui'

/**
 * The watched flight against the newest forecast: what it says now, and how that differs from
 * what the visitor last saw. While the page is open, a move into a higher band also raises a
 * browser notification, if the visitor allowed them when they started watching.
 */
export function WatchBanner() {
  const watch = useWatch()
  const { airport, hours, forecast, selectAirport } = useForecast()
  const now = useNow()
  const notified = useRef<string | null>(null)
  // Shown for a flight that was already watched when the page opened. A watch started on this
  // page is confirmed in the trip check itself; adding the banner here, above it, would push
  // the whole page down under the visitor's pointer.
  const [atLoad] = useState(() => loadWatch() !== null)

  const here = watch !== null && watch.station === airport.code
  const status = watch && here && hours.length ? watchStatus(watch, hours) : null
  const issue = forecast?.issue_time ?? null

  useEffect(() => {
    if (!watch || !status?.worse || !issue || notified.current === issue) return
    notified.current = issue
    // With push alerts the server announces the change; one from the page would repeat it.
    if (pushAvailable()) return
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    try {
      new Notification(`Fog risk for your ${fmtIstClock(new Date(watch.when))} flight is now ${status.assessment.band}`, {
        body:
          `${watch.city}: ${fmtPercent(status.assessment.peakProbability)} chance of dense fog.` +
          (status.plan ? ` Leave by ${fmtIstClock(status.plan.leaveAt)}.` : ''),
        tag: 'fogcast-watch',
      })
    } catch {
      // Some browsers only allow notifications from a service worker; the banner still shows.
    }
  }, [watch, status, issue])

  if (!atLoad || !watch || isOver(watch, now)) return null
  const when = new Date(watch.when)
  const title = `${watch.direction === 'departure' ? tr('Leaving') : tr('Landing at')} ${watch.city}, ${fmtIst(when)}`

  if (!here) {
    return (
      <aside className="glass flex flex-wrap items-center gap-3 rounded-2xl px-5 py-4" aria-label="Watched flight">
        <p className="eyebrow">{tr('Watching')}</p>
        <p className="text-mist-100">{title}</p>
        <button type="button" className={`${linkButtonClass} ml-auto`} onClick={() => selectAirport(watch.station)}>
          Show {watch.city}
        </button>
      </aside>
    )
  }
  if (!status) return null

  const { assessment, plan, points, leaveShiftMinutes, changed } = status
  const move =
    points === 0 ? 'unchanged' : `${points > 0 ? 'up' : 'down'} ${Math.abs(points)} points`
  const shift =
    leaveShiftMinutes && Math.abs(leaveShiftMinutes) >= 5
      ? `, ${fmtDuration(Math.abs(leaveShiftMinutes))} ${leaveShiftMinutes < 0 ? 'earlier' : 'later'}`
      : ''

  return (
    <aside
      className="glass flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl px-5 py-4"
      style={changed ? { borderColor: BAND_COLOR[assessment.band] } : undefined}
      aria-label="Watched flight"
      aria-live="polite"
    >
      <div>
        <p className="eyebrow">Watching{changed ? ' · changed since you last looked' : ''}</p>
        <p className="mt-1 text-mist-100">{title}</p>
      </div>
      <p className="figure text-3xl" style={{ color: BAND_COLOR[assessment.band] }}>
        {fmtPercent(assessment.peakProbability)}
        <span className="ml-2 text-sm text-mist-300">
          {BAND_LABEL[assessment.band]} · {move}
        </span>
      </p>
      {plan && (
        <p className="text-sm text-mist-200">
          {tr('Leave by')} <span className="font-semibold text-mist-50">{fmtIstClock(plan.leaveAt)}</span>
          {shift}
        </p>
      )}
      <div className="ml-auto flex flex-wrap gap-2">
        {changed && (
          <button type="button" className={linkButtonClass} onClick={() => saveWatch(markSeen(watch, status))}>
            {tr('Got it')}
          </button>
        )}
        <a className={linkButtonClass} href={routeHref('trip')}>
          {tr('Open')}
        </a>
        <button
          type="button"
          className={linkButtonClass}
          onClick={() => {
            void disablePush()
            saveWatch(null)
          }}
        >
          {tr('Stop')}
        </button>
      </div>
    </aside>
  )
}
