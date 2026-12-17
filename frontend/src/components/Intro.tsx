import { animate, AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

/**
 * Opening sequence: a visibility readout runs from zero while the wordmark sharpens out of
 * the fog, then two fog banks part to reveal the app.
 */
export function Intro() {
  const reduced = useReducedMotion() ?? false
  const [show, setShow] = useState(!reduced)
  const counter = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!show) return
    const controls = animate(0, 550, {
      duration: 1.7,
      ease: [0.3, 0, 0.1, 1],
      onUpdate: (value) => {
        if (counter.current) counter.current.textContent = String(Math.round(value)).padStart(3, '0')
      },
    })
    const id = setTimeout(() => setShow(false), 2100)
    return () => {
      controls.stop()
      clearTimeout(id)
    }
  }, [show])

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="intro"
          aria-hidden="true"
          className="fixed inset-0 z-[70] overflow-hidden"
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5, delay: 0.9 }}
        >
          {/* Two halves that slide apart on exit. */}
          <motion.div
            className="absolute inset-y-0 left-0 w-1/2 bg-night-950"
            exit={{ x: '-100%' }}
            transition={{ duration: 1.3, ease: [0.76, 0, 0.24, 1] }}
          />
          <motion.div
            className="absolute inset-y-0 right-0 w-1/2 bg-night-950"
            exit={{ x: '100%' }}
            transition={{ duration: 1.3, ease: [0.76, 0, 0.24, 1] }}
          />
          <motion.div
            className="backdrop-fog absolute -inset-x-1/4 inset-y-0 animate-drift"
            exit={{ opacity: 0, scale: 1.4 }}
            transition={{ duration: 1.1 }}
          />
          <motion.div
            className="absolute inset-0 grid place-items-center"
            exit={{ opacity: 0, scale: 1.25, filter: 'blur(30px)' }}
            transition={{ duration: 0.8, ease: [0.4, 0, 1, 1] }}
          >
            <div className="text-center">
              <motion.div
                className="display text-[4.2rem] leading-none text-mist-50 sm:text-[9rem]"
                initial={{ opacity: 0, filter: 'blur(36px)', letterSpacing: '0.5em' }}
                animate={{ opacity: 1, filter: 'blur(0px)', letterSpacing: '-0.02em' }}
                transition={{ duration: 1.7, ease: [0.19, 1, 0.22, 1] }}
              >
                Fogcast
              </motion.div>
              <div className="mt-6 flex items-center justify-center gap-4 text-mist-300">
                <span className="eyebrow">Visibility</span>
                <span className="font-semibold tabular-nums tracking-[0.2em] text-mist-50">
                  <span ref={counter}>000</span> m
                </span>
                <span className="eyebrow">Delhi IGI</span>
              </div>
              <div className="mx-auto mt-5 h-px w-56 overflow-hidden bg-white/15">
                <motion.div
                  className="h-full bg-runway shadow-[0_0_14px_rgb(139_216_255)]"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  style={{ transformOrigin: 'left' }}
                  transition={{ duration: 1.7, ease: [0.3, 0, 0.1, 1] }}
                />
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
