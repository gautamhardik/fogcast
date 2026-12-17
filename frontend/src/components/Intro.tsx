import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'

/** A short opening: the wordmark appears in fog, then the fog clears to reveal the app. */
export function Intro() {
  const reduced = useReducedMotion() ?? false
  const [show, setShow] = useState(!reduced)
  useEffect(() => {
    if (!show) return
    const id = setTimeout(() => setShow(false), 1900)
    return () => clearTimeout(id)
  }, [show])

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="intro"
          aria-hidden="true"
          className="fixed inset-0 z-50 grid place-items-center bg-night-950"
          exit={{ opacity: 0, filter: 'blur(24px)', scale: 1.08 }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="backdrop-fog absolute -inset-x-1/4 inset-y-0 animate-drift" />
          <div className="relative text-center">
            <motion.div
              className="display text-6xl text-mist-50 sm:text-8xl"
              initial={{ opacity: 0, filter: 'blur(28px)', letterSpacing: '0.4em' }}
              animate={{ opacity: 1, filter: 'blur(0px)', letterSpacing: '0.02em' }}
              transition={{ duration: 1.5, ease: [0.22, 1, 0.36, 1] }}
            >
              Fogcast
            </motion.div>
            <motion.div
              className="eyebrow mt-4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.7, duration: 0.8 }}
            >
              Delhi IGI · 48 hours ahead
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
