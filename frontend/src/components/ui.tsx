/** Small shared UI pieces: glass cards, risk pills, segmented controls, animated numbers. */
import {
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from 'motion/react'
import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { tr } from '../lib/i18n'
import { BAND_COLOR, type RiskBand } from '../lib/risk'
import { cx } from './cx'

interface CardProps extends HTMLMotionProps<'section'> {
  children: ReactNode
  /** Tilt towards the pointer with a moving highlight (pointer devices only). */
  tilt?: boolean
  /** Position in a staggered entrance. */
  index?: number
}

export function Card({ children, className, tilt = false, index = 0, ...rest }: CardProps) {
  const reduced = useReducedMotion() ?? false
  const rotateX = useSpring(0, { stiffness: 160, damping: 18 })
  const rotateY = useSpring(0, { stiffness: 160, damping: 18 })
  const glowX = useMotionValue(50)
  const glowY = useMotionValue(0)
  const glow = useMotionTemplate`radial-gradient(520px circle at ${glowX}% ${glowY}%, rgb(245 242 235 / 0.06), transparent 55%)`
  const interactive = tilt && !reduced

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse') return
    const box = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - box.left) / box.width
    const py = (event.clientY - box.top) / box.height
    glowX.set(px * 100)
    glowY.set(py * 100)
    if (interactive) {
      rotateY.set((px - 0.5) * 2.4)
      rotateX.set((0.5 - py) * 2.4)
    }
  }
  function onPointerLeave() {
    rotateX.set(0)
    rotateY.set(0)
  }

  return (
    <motion.section
      // No filter here: a filter on a card or its ancestors would stop backdrop-filter from
      // seeing the scene behind it.
      initial={reduced ? false : { opacity: 0, y: 48 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -6% 0px' }}
      transition={{ duration: 1.2, delay: Math.min(index, 3) * 0.09, ease: [0.22, 1, 0.36, 1] }}
      style={interactive ? { rotateX, rotateY, transformPerspective: 1100 } : { transformPerspective: 1100 }}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className={cx('glass group/card min-w-0 p-6 sm:p-9', className)}
      {...rest}
    >
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-500 group-hover/card:opacity-100"
        style={{ background: glow }}
      />
      <div className="relative">{children}</div>
    </motion.section>
  )
}

export function RiskPill({ band, className }: { band: RiskBand; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium',
        className,
      )}
      style={{
        color: BAND_COLOR[band],
        borderColor: `${BAND_COLOR[band]}55`,
        background: `${BAND_COLOR[band]}12`,
      }}
    >
      <span className="relative flex h-2 w-2">
        {band === 'high' && (
          <span
            className="absolute inset-0 animate-pulse-soft rounded-xl"
            style={{ background: BAND_COLOR[band] }}
          />
        )}
        <span className="relative h-2 w-2 rounded-xl" style={{ background: BAND_COLOR[band] }} />
      </span>
      {tr({ low: 'Low risk', moderate: 'Moderate risk', high: 'High risk' }[band])}
    </span>
  )
}

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode
  tone?: 'neutral' | 'warn' | 'info'
  className?: string
}) {
  const tones = {
    neutral: 'border-mist-50/12 bg-night-950/40 text-mist-200',
    warn: 'border-beacon/40 bg-beacon/15 text-beacon',
    info: 'border-runway/35 bg-runway/10 text-runway',
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}

/** A radio group drawn as a sliding pill. */
export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  const id = useId()
  return (
    <fieldset>
      <legend className="eyebrow mb-2">{label}</legend>
      <div className="glass-soft relative grid auto-cols-fr grid-flow-col !rounded-full p-1">
        {options.map((option) => {
          const selected = option.value === value
          return (
            <label
              key={option.value}
              className={cx(
                'relative cursor-pointer rounded-full px-3 py-2.5 text-center text-sm font-medium transition-colors duration-500 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-runway',
                selected ? 'text-night-950' : 'text-mist-200 hover:text-mist-50',
              )}
            >
              <input
                type="radio"
                name={id}
                value={option.value}
                checked={selected}
                onChange={() => onChange(option.value)}
                className="sr-only"
              />
              {selected && (
                <motion.span
                  layoutId={`${id}-pill`}
                  className="absolute inset-0 rounded-full bg-mist-50"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative">{option.label}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost'
}

export function Button({ variant = 'primary', className, children, ...rest }: ButtonProps) {
  return (
    <button
      className={cx(
        'inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-medium transition duration-500 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'primary'
          ? 'bg-mist-50 text-night-950 hover:bg-white'
          : 'border border-mist-50/15 text-mist-100 hover:border-mist-50/40 hover:bg-mist-50/5',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

export const linkButtonClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-mist-50/12 px-4 text-sm font-medium text-mist-100 transition duration-500 ease-out hover:border-mist-50/40 hover:bg-mist-50/5 active:scale-[0.98]'

/** Counts up to a value when it changes; shows the final value at once with reduced motion. */
export function AnimatedNumber({
  value,
  format = (v) => String(Math.round(v)),
  className,
}: {
  value: number
  format?: (value: number) => string
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const previous = useRef(0)
  const reduced = useReducedMotion() ?? false
  const formatRef = useRef(format)
  useEffect(() => {
    formatRef.current = format
  })

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (reduced) {
      node.textContent = formatRef.current(value)
      previous.current = value
      return
    }
    const controls = animate(previous.current, value, {
      duration: 1.3,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => {
        node.textContent = formatRef.current(latest)
      },
    })
    previous.current = value
    return () => controls.stop()
  }, [value, reduced])

  return (
    <span ref={ref} className={className}>
      {format(value)}
    </span>
  )
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="glass flex flex-wrap items-center gap-4 rounded-2xl p-5">
      <p className="min-w-0 flex-1 text-mist-100">{message}</p>
      {onRetry && (
        <Button variant="ghost" onClick={onRetry}>
          {tr('Try again')}
        </Button>
      )}
    </div>
  )
}

/**
 * A small gauge: a ring that fills to a probability. It turns a number into something that is
 * read at a glance, and it sweeps to its new value whenever the number changes.
 */
export function RiskRing({ value, color, size = 56 }: { value: number; color: string; size?: number }) {
  const stroke = 4
  const radius = (size - stroke) / 2
  const length = 2 * Math.PI * radius
  const share = Math.min(1, Math.max(0, value))
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgb(245 242 235 / 0.14)" strokeWidth={stroke} />
      <motion.circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={length}
        initial={{ strokeDashoffset: length }}
        animate={{ strokeDashoffset: length * (1 - share), stroke: color }}
        transition={{ type: 'spring', stiffness: 60, damping: 16 }}
      />
    </svg>
  )
}
