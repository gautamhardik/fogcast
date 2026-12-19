import { tr } from './lib/i18n'
import { motion, MotionConfig } from 'motion/react'
import { lazy, Suspense, type ReactNode } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Shell } from './components/Shell'
import type { Route } from './hooks/useHashRoute'
import { useSmoothScroll } from './hooks/useSmoothScroll'
import { Intro } from './components/Intro'
import { ForecastProvider } from './lib/forecastStore'
import { Backdrop } from './scene/Backdrop'
import { ForecastScreen } from './screens/ForecastScreen'
import { TripScreen } from './screens/TripScreen'

// The assistant pulls in the sign-in library and the replay its own charts, so both load
// after the first screen.
const AssistantScreen = lazy(() => import('./screens/AssistantScreen'))
const ReplayScreen = lazy(() => import('./screens/ReplayScreen'))

const CHAPTERS: Partial<Record<Route, { number: string; label: string }>> = {
  trip: { number: '02', label: tr('Your flight') },
  assistant: { number: '03', label: tr('Ask') },
  replay: { number: '04', label: tr('Proof') },
}

function Section({ id, children }: { id: Route; children: ReactNode }) {
  const chapter = CHAPTERS[id]
  return (
    <section id={id} className={id === 'forecast' ? undefined : 'scroll-mt-24 pt-24 sm:pt-36'}>
      {chapter && (
        // A quiet marker between the parts of the page, like a chapter number in a book.
        <motion.div
          aria-hidden="true"
          className="mb-8 flex items-center gap-4"
          initial={{ opacity: 0, x: -24 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, margin: '0px 0px -12% 0px' }}
          transition={{ duration: 1, ease: [0.22, 1, 0.36, 1] }}
        >
          <span className="display text-4xl italic text-runway">{chapter.number}</span>
          <span className="eyebrow !text-mist-200">{chapter.label}</span>
          <motion.span
            className="h-px flex-1 origin-left bg-mist-50/15"
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 1.6, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          />
        </motion.div>
      )}
      <ErrorBoundary>
        <Suspense fallback={<div className="skeleton h-72" aria-busy="true" />}>{children}</Suspense>
      </ErrorBoundary>
    </section>
  )
}

/** One continuous page: the forecast, then the trip check, the assistant and the replay. */
export default function App() {
  useSmoothScroll()
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary silent>
        <Backdrop />
      </ErrorBoundary>
      <Intro />
      <ForecastProvider>
        <Shell>
          <Section id="forecast">
            <ForecastScreen />
          </Section>
          <Section id="trip">
            <TripScreen />
          </Section>
          <Section id="assistant">
            <AssistantScreen />
          </Section>
          <Section id="replay">
            <ReplayScreen />
          </Section>
        </Shell>
      </ForecastProvider>
    </MotionConfig>
  )
}
