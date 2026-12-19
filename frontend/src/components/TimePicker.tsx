import { tr } from '../lib/i18n'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { ClockIcon } from './icons'
import { cx } from './cx'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)
const two = (n: number) => String(n).padStart(2, '0')

interface TimePickerProps {
  id: string
  /** "HH:MM", or "" before a time is chosen. */
  value: string
  onChange: (value: string) => void
  /** Colour for an hour's fog risk on the chosen day, or null when the forecast does not reach it. */
  hourColor: (hour: number) => string | null
  describedBy?: string
}

/**
 * A time field that opens a grid of hours and minutes. Each hour carries a dot in the colour of
 * its fog risk, so the picker doubles as a glance at the day. Hours the forecast does not cover
 * cannot be chosen.
 */
export function TimePicker({ id, value, onChange, hourColor, describedBy }: TimePickerProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [hourPart, minutePart] = value ? value.split(':').map(Number) : [null, null]

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pickHour = (h: number) => onChange(`${two(h)}:${two(minutePart ?? 0)}`)
  const pickMinute = (m: number) => {
    onChange(`${two(hourPart ?? 6)}:${two(m)}`)
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div ref={root} className="relative" data-popover-open={open || undefined}>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={describedBy}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          'glass-soft flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left transition duration-300 hover:border-mist-50/30',
          open && 'border-mist-50/40',
        )}
      >
        <ClockIcon width={18} height={18} className="text-mist-300" />
        {value ? (
          <span className="figure text-2xl text-mist-50">{value}</span>
        ) : (
          <span className="text-mist-300">{tr('Choose a time')}</span>
        )}
        <span className="ml-auto text-xs tracking-wider text-mist-400">IST</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Choose the flight time"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="absolute left-0 right-0 top-[calc(100%+0.5rem)] z-50 origin-top rounded-3xl border border-mist-50/15 bg-night-900 p-4 shadow-2xl shadow-night-950/60 backdrop-blur-2xl"
          >
            <div className="flex items-baseline justify-between">
              <p className="eyebrow text-mist-300">{tr('Hour')}</p>
              <p className="flex items-center gap-3 text-[11px] text-mist-400" aria-hidden="true">
                <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-risk-low" />{tr('low')}</span>
                <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-risk-moderate" />{tr('moderate')}</span>
                <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-risk-high" />{tr('high')}</span>
              </p>
            </div>
            <div className="mt-2 grid grid-cols-6 gap-1.5">
              {HOURS.map((h) => {
                const color = hourColor(h)
                const selected = hourPart === h
                return (
                  <button
                    key={h}
                    type="button"
                    disabled={color === null}
                    onClick={() => pickHour(h)}
                    aria-pressed={selected}
                    aria-label={`${two(h)} hours`}
                    className={cx(
                      'relative flex h-10 flex-col items-center justify-center rounded-xl text-sm tabular-nums transition duration-200',
                      selected
                        ? 'bg-mist-50 font-semibold text-night-950'
                        : 'text-mist-100 hover:bg-mist-50/10',
                      color === null && 'cursor-not-allowed opacity-25 hover:bg-transparent',
                    )}
                  >
                    {two(h)}
                    {color && (
                      <span className="absolute bottom-1 h-1 w-1 rounded-full" style={{ background: color }} aria-hidden="true" />
                    )}
                  </button>
                )
              })}
            </div>
            <p className="eyebrow mt-4 text-mist-300">{tr('Minute')}</p>
            <div className="mt-2 grid grid-cols-6 gap-1.5">
              {MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={hourPart === null}
                  onClick={() => pickMinute(m)}
                  aria-pressed={minutePart === m && hourPart !== null}
                  aria-label={`${two(m)} minutes`}
                  className={cx(
                    'h-9 rounded-xl text-sm tabular-nums transition duration-200',
                    minutePart === m && hourPart !== null
                      ? 'bg-mist-50 font-semibold text-night-950'
                      : 'text-mist-100 hover:bg-mist-50/10',
                    hourPart === null && 'cursor-not-allowed opacity-25 hover:bg-transparent',
                  )}
                >
                  :{two(m)}
                </button>
              ))}
            </div>
            {hourPart === null && <p className="mt-3 text-xs text-mist-400">{tr('Pick the hour first.')}</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
