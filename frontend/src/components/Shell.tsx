import { setSceneSection } from '../scene/store'
import { lang, switchLang, tr } from '../lib/i18n'
import { motion, useScroll, useSpring, useTransform } from 'motion/react'
import { useEffect, type ComponentType, type ReactNode, type SVGProps } from 'react'
import { config } from '../config'
import { routeHref, useActiveSection, type Route } from '../hooks/useHashRoute'
import { Logo } from './Logo'
import { AirportPicker } from './AirportPicker'
import { cx } from './cx'
import { ChatIcon, FogIcon, PlaneIcon, ReplayIcon } from './icons'

const NAV: { route: Route; label: string; short: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
  { route: 'forecast', label: tr('Forecast'), short: tr('Forecast'), icon: FogIcon },
  { route: 'trip', label: tr('Trip check'), short: tr('Trip'), icon: PlaneIcon },
  { route: 'assistant', label: tr('Assistant'), short: tr('Ask'), icon: ChatIcon },
  { route: 'replay', label: tr('Replay'), short: tr('Replay'), icon: ReplayIcon },
]

function NavLinks({ route, id, compact }: { route: Route; id: string; compact: boolean }) {
  return (
    <ul className={cx('flex items-center', compact ? 'justify-between' : 'gap-0.5')}>
      {NAV.map((item) => {
        const active = item.route === route
        const Icon = item.icon
        return (
          <li key={item.route} className={compact ? 'flex-1' : undefined}>
            <a
              href={routeHref(item.route)}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'relative flex items-center justify-center rounded-full font-medium transition-colors duration-500',
                compact ? 'min-h-13 flex-col gap-1 px-1 py-2 text-[11px]' : 'min-h-10 whitespace-nowrap px-3 text-sm lg:px-4',
                active ? 'text-night-950' : 'text-mist-200 hover:text-mist-50',
              )}
            >
              {active && (
                <motion.span
                  layoutId={`${id}-active`}
                  className="absolute inset-0 rounded-full bg-mist-50"
                  transition={{ type: 'spring', stiffness: 260, damping: 30 }}
                />
              )}
              {compact && <Icon className="relative" width={19} height={19} />}
              <span className="relative">{compact ? item.short : item.label}</span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

/** A hairline under the header: a small plane flies along it as the page is read. */
function FlightLine() {
  const { scrollYProgress } = useScroll()
  const progress = useSpring(scrollYProgress, { stiffness: 90, damping: 24, mass: 0.6 })
  const x = useTransform(progress, (value) => `${value * 100}%`)
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px]">
      <motion.div className="absolute inset-y-0 left-0 w-full origin-left bg-gradient-to-r from-transparent via-runway/50 to-runway" style={{ scaleX: progress }} />
      <motion.div className="absolute -top-[2px] left-0 w-full" style={{ x }}>
        <PlaneIcon width={18} height={18} className="-ml-[9px] rotate-45 text-runway" />
      </motion.div>
    </div>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const route = useActiveSection()
  useEffect(() => setSceneSection(route), [route])
  return (
    <div className="relative mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 pb-28 sm:px-8 md:pb-14">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-mist-50 focus:px-4 focus:py-2 focus:text-night-950"
      >
        {tr('Skip to content')}
      </a>
      <header className="sticky top-0 z-30 -mx-5 flex h-20 items-center justify-between gap-4 px-5 sm:-mx-8 sm:px-8">
        {/* Frosting behind the header, on its own layer so the airport list is not blurred or cut. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 -z-10 w-screen -translate-x-1/2 bg-night-950/40 backdrop-blur-xl [mask-image:linear-gradient(#000_55%,transparent)]" />
        <FlightLine />
        <div className="flex items-center gap-4 sm:gap-8">
          <a href="#forecast" className="group flex items-center" aria-label="Fogcast, back to the top">
            <Logo className="text-[1.9rem]" />
          </a>
          <AirportPicker />
        </div>
        <nav
          aria-label="Main"
          className="hidden rounded-full border border-mist-50/10 bg-night-900/55 p-1 backdrop-blur-xl md:block"
        >
          <NavLinks route={route} id="top" compact={false} />
        </nav>
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => switchLang(lang === 'hi' ? 'en' : 'hi')}
          lang={lang === 'hi' ? 'en' : 'hi'}
          aria-label={lang === 'hi' ? 'Switch to English' : 'हिंदी में देखें'}
          title={lang === 'hi' ? 'Switch to English' : 'हिंदी में देखें'}
          className="inline-flex min-h-9 items-center rounded-full border border-mist-50/12 bg-night-900/55 px-3 text-xs font-semibold text-mist-100 backdrop-blur-xl transition-colors duration-300 hover:border-mist-50/40"
        >
          {lang === 'hi' ? 'EN' : 'हिंदी'}
        </button>
        {config.demo ? (
          <span
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-mist-50/12 bg-night-900/55 px-3.5 py-1.5 text-xs font-medium text-mist-200 backdrop-blur-xl"
            title="No API is configured, so the app is showing built-in sample data."
          >
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-runway" />
            {tr('Demo')}<span className="hidden sm:inline"> {tr('data')}</span>
          </span>
        ) : (
          <span className="hidden items-center gap-2 rounded-full border border-mist-50/12 bg-night-900/55 px-3.5 py-1.5 text-xs font-medium text-mist-200 backdrop-blur-xl sm:inline-flex">
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-risk-low" />
            {tr('Live')}
          </span>
        )}
        </div>
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <section aria-label={tr('Back to the forecast')} className="mt-28 text-center sm:mt-40">
        <p className="display text-[min(13vw,7rem)] leading-[0.95] text-mist-50">
          {tr('Fly when it is')} <em className="text-risk-low">{tr('clear')}</em>
        </p>
        <a
          href="#forecast"
          className="mt-8 inline-flex min-h-12 items-center gap-2.5 rounded-full bg-mist-50 px-6 text-sm font-medium text-night-800 shadow-lg shadow-mist-50/20 transition-transform duration-300 hover:-translate-y-0.5"
        >
          <PlaneIcon width={17} height={17} className="-rotate-45" />
          {tr('Back to the forecast')}
        </a>
      </section>

      <footer className="mt-20 flex flex-wrap items-end justify-between gap-6 border-t border-mist-50/15 pt-8 text-sm text-mist-200">
        <p className="max-w-xl">
          {tr('Dense fog means visibility under 550 m. A forecast is a probability, not a promise: check with your airline before you travel.')}
        </p>
        <p className="display text-2xl text-mist-200">
          {tr('All times in')} <em>IST</em>
        </p>
        {/* Open-Meteo data is CC BY 4.0, which asks for credit where it is shown. */}
        <p className="w-full text-xs text-mist-300">
          {tr('Data')}: {tr('weather forecasts and history from')}{' '}
          <a href="https://open-meteo.com/" className="underline decoration-mist-50/30 underline-offset-2 hover:decoration-mist-50" target="_blank" rel="noopener noreferrer">Open-Meteo</a> (
          <a href="https://creativecommons.org/licenses/by/4.0/" className="underline decoration-mist-50/30 underline-offset-2 hover:decoration-mist-50" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
          ), {tr('airport reports from the')}{' '}
          <a href="https://mesonet.agron.iastate.edu/" className="underline decoration-mist-50/30 underline-offset-2 hover:decoration-mist-50" target="_blank" rel="noopener noreferrer">Iowa Environmental Mesonet</a>
          {config.flightLookup && (
            <>
              , {tr('flight times from')}{' '}
              <a href="https://aviationstack.com/" className="underline decoration-mist-50/30 underline-offset-2 hover:decoration-mist-50" target="_blank" rel="noopener noreferrer">aviationstack</a>
            </>
          )}
          .{' '}
          <a href="https://github.com/gautamhardik/fogcast" className="underline decoration-mist-50/30 underline-offset-2 hover:decoration-mist-50" target="_blank" rel="noopener noreferrer">{tr('Source code')}</a>
        </p>
      </footer>

      <nav
        aria-label="Main"
        className="fixed inset-x-4 bottom-4 z-40 rounded-full border border-mist-50/10 bg-night-900/80 p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden"
      >
        <NavLinks route={route} id="dock" compact />
      </nav>
    </div>
  )
}
