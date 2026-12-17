import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { Intro } from './components/Intro'
import { Shell } from './components/Shell'
import { useHashRoute, type Route } from './hooks/useHashRoute'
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
    window.scrollTo({ top: 0 })
  }, [route])

  return (
    <MotionConfig reducedMotion="user">
      <Backdrop />
      <Intro />
      <ForecastProvider>
        <Shell route={route}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={route}
              initial={reduced ? false : { opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -24, scale: 0.985 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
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
