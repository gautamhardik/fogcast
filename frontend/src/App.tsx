import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { Curtain } from './components/effects'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Intro } from './components/Intro'
import { Shell } from './components/Shell'
import { useHashRoute, type Route } from './hooks/useHashRoute'
import { useSmoothScroll } from './hooks/useSmoothScroll'
import { ForecastProvider } from './lib/forecastStore'
import { Backdrop } from './scene/Backdrop'
import { setSceneView } from './scene/store'
import { ForecastScreen } from './screens/ForecastScreen'
import { TripScreen } from './screens/TripScreen'

// The assistant pulls in the sign-in library and the replay screen its own charts, so both
// load on demand.
const AssistantScreen = lazy(() => import('./screens/AssistantScreen'))
const ReplayScreen = lazy(() => import('./screens/ReplayScreen'))

/** Seconds after a route change at which the curtain fully covers the screen. */
const CURTAIN_COVER_S = 0.55

const TITLES: Record<Route, string> = {
  forecast: 'Fogcast · Airport fog risk, 48 hours ahead',
  trip: 'Trip check · Fogcast',
  assistant: 'Trip assistant · Fogcast',
  replay: 'Replay and track record · Fogcast',
}

function Screen({ route }: { route: Route }) {
  if (route === 'trip') return <TripScreen />
  if (route === 'assistant') return <AssistantScreen />
  if (route === 'replay') return <ReplayScreen />
  return <ForecastScreen />
}

export default function App() {
  const route = useHashRoute()
  const reduced = useReducedMotion() ?? false

  useEffect(() => {
    setSceneView(route)
    document.title = TITLES[route]
  }, [route])
  useSmoothScroll(route)

  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary silent>
        <Backdrop />
      </ErrorBoundary>
      <Intro />
      <Curtain route={route} />
      <ForecastProvider>
        <Shell route={route}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={route}
              // The old screen holds until the curtain covers it; the new one is already in
              // place when the curtain lifts.
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.01 } }}
              exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.01, delay: CURTAIN_COVER_S } }}
            >
              <ErrorBoundary>
                <Suspense fallback={<div className="skeleton h-72" aria-busy="true" />}>
                  <Screen route={route} />
                </Suspense>
              </ErrorBoundary>
            </motion.div>
          </AnimatePresence>
        </Shell>
      </ForecastProvider>
    </MotionConfig>
  )
}
