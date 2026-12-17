import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Letters } from './kinetic'

const EASE = [0.65, 0, 0.35, 1] as const

/**
 * Opening: the wordmark rises letter by letter on a dark sheet, then the sheet lifts away
 * with a curved trailing edge to show the airfield. Skipped under reduced motion.
 */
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
        <motion.div key="intro" aria-hidden="true" className="fixed inset-0 z-[70]" exit={{ opacity: 1 }} transition={{ duration: 1.3 }}>
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
            <motion.path
              fill="#06080a"
              initial={{ d: 'M0,0 L100,0 L100,100 Q50,100 0,100 Z' }}
              exit={{ d: ['M0,0 L100,0 L100,100 Q50,100 0,100 Z', 'M0,0 L100,0 L100,46 Q50,112 0,46 Z', 'M0,0 L100,0 L100,0 Q50,0 0,0 Z'] }}
              transition={{ duration: 1.2, times: [0, 0.5, 1], ease: EASE }}
            />
          </svg>
          <motion.div
            className="absolute inset-0 grid place-items-center"
            exit={{ opacity: 0, y: -60 }}
            transition={{ duration: 0.55, ease: EASE }}
          >
            <div className="text-center">
              <div className="display flex justify-center text-[5rem] text-mist-50 sm:text-[9.5rem]">
                <Letters text="Fog" delay={0.1} />
                <Letters text="cast" delay={0.25} className="italic" />
              </div>
              <motion.p
                className="eyebrow mt-5"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 1, delay: 0.7 }}
              >
                Delhi fog, forty-eight hours ahead
              </motion.p>
              <div className="mx-auto mt-7 h-px w-40 overflow-hidden bg-mist-50/12">
                <motion.div
                  className="h-full bg-mist-50/70"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  style={{ transformOrigin: 'left' }}
                  transition={{ duration: 1.6, ease: EASE }}
                />
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
