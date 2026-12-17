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
import { BAND_COLOR, BAND_LABEL, type RiskBand } from '../lib/risk'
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
  const glow = useMotionTemplate`radial-gradient(520px circle at ${glowX}% ${glowY}%, rgb(170 215 255 / 0.13), transparent 55%)`
  const interactive = tilt && !reduced

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse') return
    const box = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - box.left) / box.width
    const py = (event.clientY - box.top) / box.height
    glowX.set(px * 100)
    glowY.set(py * 100)
    if (interactive) {
      rotateY.set((px - 0.5) * 5)
      rotateX.set((0.5 - py) * 5)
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
      initial={reduced ? false : { opacity: 0, y: 70, scale: 0.94, rotateX: 9 }}
      whileInView={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
      viewport={{ once: true, margin: '0px 0px -8% 0px' }}
      transition={{ duration: 1.1, delay: Math.min(index, 3) * 0.08, ease: [0.19, 1, 0.22, 1] }}
      style={interactive ? { rotateX, rotateY, transformPerspective: 1100 } : { transformPerspective: 1100 }}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className={cx('glass group/card min-w-0 rounded-3xl p-5 sm:p-7', className)}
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
        'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold',
        className,
      )}
      style={{
        color: BAND_COLOR[band],
        borderColor: `${BAND_COLOR[band]}55`,
        background: `${BAND_COLOR[band]}1a`,
      }}
    >
      <span className="relative flex h-2 w-2">
        {band === 'high' && (
          <span
            className="absolute inset-0 animate-pulse-soft rounded-full"
            style={{ background: BAND_COLOR[band] }}
          />
        )}
        <span className="relative h-2 w-2 rounded-full" style={{ background: BAND_COLOR[band] }} />
      </span>
      {BAND_LABEL[band]} risk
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
    neutral: 'border-white/10 bg-white/5 text-mist-200',
    warn: 'border-beacon/40 bg-beacon/15 text-beacon',
    info: 'border-runway/35 bg-runway/10 text-runway',
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold',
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
      <div className="glass-soft relative grid auto-cols-fr grid-flow-col rounded-2xl p-1">
        {options.map((option) => {
          const selected = option.value === value
          return (
            <label
              key={option.value}
              className={cx(
                'relative cursor-pointer rounded-xl px-3 py-2.5 text-center text-sm font-semibold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-runway',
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
                  className="absolute inset-0 rounded-xl bg-mist-50 shadow-[0_0_24px_rgb(139_216_255/0.35)]"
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
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-5 text-sm font-semibold transition duration-300 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45',
        variant === 'primary'
          ? 'bg-mist-50 text-night-950 shadow-[0_0_30px_rgb(139_216_255/0.25)] hover:shadow-[0_0_44px_rgb(139_216_255/0.55)]'
          : 'glass-soft text-mist-100 hover:bg-white/10',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

export const linkButtonClass =
  'glass-soft inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold text-mist-100 transition duration-300 hover:bg-white/10 active:scale-[0.97]'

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
    <div role="alert" className="glass flex flex-wrap items-center gap-4 rounded-3xl p-5">
      <p className="min-w-0 flex-1 text-mist-100">{message}</p>
      {onRetry && (
        <Button variant="ghost" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}
