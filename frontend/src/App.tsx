import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { CursorGlow, FogWipe } from './components/effects'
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

const TITLES: Record<Route, string> = {
  forecast: 'Fogcast · Delhi fog risk, 48 hours ahead',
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
      <Backdrop />
      <Intro />
      <FogWipe route={route} />
      <CursorGlow />
      <ForecastProvider>
        <Shell route={route}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={route}
              initial={reduced ? false : { opacity: 0, y: 40, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? undefined : { opacity: 0, scale: 1.03 }}
              transition={{ duration: 0.45, ease: [0.19, 1, 0.22, 1] }}
            >
              <Suspense fallback={<div className="skeleton h-72" aria-busy="true" />}>
                <Screen route={route} />
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </Shell>
      </ForecastProvider>
    </MotionConfig>
  )
}
