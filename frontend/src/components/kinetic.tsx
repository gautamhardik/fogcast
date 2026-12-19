/** Kinetic type: letter reveals, rolling digits and a marquee that reacts to scroll speed. */
import {
  motion,
  useAnimationFrame,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  useVelocity,
} from 'motion/react'
import { Fragment, useRef, type CSSProperties, type ReactNode } from 'react'
import { BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import { fmtIstClock } from '../lib/time'
import type { HourRisk } from '../lib/trip'
import { cx } from './cx'

/**
 * A line of capitals whose letters swing up from behind a mask one after another.
 * Decorative: the parent heading carries the accessible name.
 */
export function Letters({
  text,
  className,
  delay = 0,
  style,
}: {
  text: string
  className?: string
  delay?: number
  style?: CSSProperties
}) {
  const reduced = useReducedMotion() ?? false
  return (
    <span aria-hidden="true" className={cx('block whitespace-nowrap', className)} style={style}>
      {graphemes(text).map((char, i) => (
        // Padding gives descenders and italic overhangs room inside the mask; the negative
        // margin gives the space back so the line still sets normally.
        <span key={i} className="-my-[0.2em] -mr-[0.06em] inline-block overflow-hidden py-[0.2em] pr-[0.06em] align-bottom">
          <motion.span
            className="inline-block will-change-transform"
            initial={reduced ? false : { y: '115%', rotate: 12, scaleY: 1.6 }}
            animate={{ y: '0%', rotate: 0, scaleY: 1 }}
            transition={{ duration: 1.15, delay: delay + i * 0.045, ease: [0.19, 1, 0.22, 1] }}
            style={{ transformOrigin: 'left bottom' }}
          >
            {char === ' ' ? '\u00a0' : char}
          </motion.span>
        </span>
      ))}
    </span>
  )
}

/**
 * A heading whose words rise from behind a mask one after another when it comes into view.
 * A word wrapped in asterisks is set in italics: "Will fog affect *my flight?*". The words
 * are real text, so the heading reads and is found as one sentence.
 */
export function Words({ text, delay = 0 }: { text: string; delay?: number }) {
  const reduced = useReducedMotion() ?? false
  const words = splitEmphasis(text)
  return (
    <>
      {words.map((item, i) => (
        <Fragment key={i}>
          <span className="-my-[0.18em] inline-block overflow-hidden py-[0.18em] align-bottom">
            <motion.span
              className={cx('inline-block will-change-transform', item.italic && 'italic')}
              // Just past the mask, not far past it: the word must keep a sliver inside the
              // mask or the in-view check never sees it (taller Devanagari lines showed this).
              initial={reduced ? false : { y: '105%' }}
              whileInView={{ y: '0%' }}
              viewport={{ once: true }}
              transition={{ duration: 1.1, delay: delay + i * 0.07, ease: [0.22, 1, 0.36, 1] }}
            >
              {item.word}
            </motion.span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </>
  )
}

/**
 * The letters as a reader sees them. Devanagari builds one letter from several code points
 * (a consonant and its vowel sign), which must move together.
 */
function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment)
  }
  return [...text]
}

/** Splits "a *b c* d" into words, marking those between asterisks as italic. */
function splitEmphasis(text: string): { word: string; italic: boolean }[] {
  return text.split('*').flatMap((part, i) =>
    part
      .split(' ')
      .filter((word) => word !== '')
      .map((word) => ({ word, italic: i % 2 === 1 })),
  )
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']

/**
 * Text whose digits roll to their new value like a counter wheel. Screen readers get the
 * plain value.
 */
export function Roll({ value, className, style }: { value: string; className?: string; style?: CSSProperties }) {
  const reduced = useReducedMotion() ?? false
  if (reduced) {
    return (
      <span className={className} style={style}>
        {value}
      </span>
    )
  }
  const chars = [...value]
  return (
    <span className={cx('inline-flex', className)} style={style}>
      <span className="sr-only">{value}</span>
      {chars.map((char, i) => {
        // Keyed from the right so the units wheel stays the units wheel as digits are added.
        const key = chars.length - i
        if (!DIGITS.includes(char)) {
          return (
            <span key={key} aria-hidden="true">
              {char}
            </span>
          )
        }
        return (
          <span key={key} aria-hidden="true" className="inline-block h-[1em] overflow-hidden leading-none">
            <motion.span
              className="block"
              initial={{ y: '0em' }}
              animate={{ y: `-${Number(char)}em` }}
              transition={{ type: 'spring', stiffness: 70, damping: 16, mass: 1 + i * 0.25 }}
            >
              {DIGITS.map((digit) => (
                <span key={digit} className="block h-[1em]">
                  {digit}
                </span>
              ))}
            </motion.span>
          </span>
        )
      })}
    </span>
  )
}

/**
 * An endless band of content that drifts sideways, speeds up and leans with the scroll, and
 * reverses when the page scrolls back up. Decorative.
 */
export function Marquee({
  children,
  speed = 40,
  className,
}: {
  children: ReactNode
  /** Pixels per second when the page is still. */
  speed?: number
  className?: string
}) {
  const reduced = useReducedMotion() ?? false
  const strip = useRef<HTMLDivElement>(null)
  const x = useMotionValue(0)
  const { scrollY } = useScroll()
  const velocity = useSpring(useVelocity(scrollY), { stiffness: 300, damping: 60 })
  const skew = useTransform(velocity, [-2500, 0, 2500], [14, 0, -14], { clamp: true })

  useAnimationFrame((_, delta) => {
    const half = (strip.current?.scrollWidth ?? 0) / 2
    if (reduced || half === 0) return
    const v = velocity.get()
    const direction = v < -40 ? -1 : 1
    let next = x.get() - direction * (speed + Math.abs(v) * 0.45) * (delta / 1000)
    if (next <= -half) next += half
    if (next > 0) next -= half
    x.set(next)
  })

  return (
    <div className={cx('ticker-mask overflow-hidden', className)} aria-hidden="true">
      <motion.div ref={strip} className="flex w-max will-change-transform" style={{ x, skewX: skew }}>
        <div className="flex shrink-0 items-center">{children}</div>
        <div className="flex shrink-0 items-center">{children}</div>
      </motion.div>
    </div>
  )
}

/** The coming hours as a quiet moving strip. The chart and table carry the same data. */
export function HourTicker({ hours, className }: { hours: HourRisk[]; className?: string }) {
  const items = hours.slice(0, 24)
  if (items.length === 0) return null
  return (
    <Marquee speed={46} className={className}>
      {items.map((hour) => {
        const band = riskBand(hour.probability)
        return (
          <span key={hour.time.getTime()} className="mono flex items-baseline gap-2.5 border-l border-mist-50/12 px-6 py-1">
            <span className="text-sm text-mist-300">{fmtIstClock(hour.time)}</span>
            <span className="figure text-2xl" style={{ color: BAND_COLOR[band] }}>
              {fmtPercent(hour.probability)}
            </span>
          </span>
        )
      })}
    </Marquee>
  )
}

/** A band of very large words, alternately roman and italic, that drifts with the scroll. */
export function WordBand({ words, className }: { words: string[]; className?: string }) {
  return (
    <Marquee speed={70} className={className}>
      {words.map((word, i) => (
        <span key={i} className="flex items-center">
          <span
            className={cx(
              'display px-7 text-[21vw] leading-[1.1] sm:text-[10.5rem]',
              i % 2 === 0 ? 'outline-type italic' : 'text-mist-50',
            )}
          >
            {word}
          </span>
          <span className="h-3 w-3 rotate-45 bg-runway" />
        </span>
      ))}
    </Marquee>
  )
}
