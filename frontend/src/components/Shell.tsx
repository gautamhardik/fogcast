import { motion } from 'motion/react'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { config } from '../config'
import { routeHref, type Route } from '../hooks/useHashRoute'
import { AirportPicker } from './AirportPicker'
import { cx } from './cx'
import { ChatIcon, FogIcon, PlaneIcon, ReplayIcon } from './icons'

const NAV: { route: Route; label: string; short: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
  { route: 'forecast', label: 'Forecast', short: 'Forecast', icon: FogIcon },
  { route: 'trip', label: 'Trip check', short: 'Trip', icon: PlaneIcon },
  { route: 'assistant', label: 'Assistant', short: 'Ask', icon: ChatIcon },
  { route: 'replay', label: 'Replay', short: 'Replay', icon: ReplayIcon },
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
                compact ? 'min-h-13 flex-col gap-1 px-1 py-2 text-[11px]' : 'min-h-10 px-4 text-sm',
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

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  return (
    <div className="relative mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 pb-28 sm:px-8 md:pb-14">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-mist-50 focus:px-4 focus:py-2 focus:text-night-950"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 -mx-5 flex h-20 items-center justify-between gap-4 bg-gradient-to-b from-night-950 via-night-950/80 to-transparent px-5 sm:-mx-8 sm:px-8">
        <div className="flex items-center gap-3 sm:gap-4">
          <a href="#/" className="group flex items-baseline" aria-label="Fogcast home">
            <span className="display text-[1.9rem] text-mist-50">
              Fog<em>cast</em>
            </span>
          </a>
          <AirportPicker />
        </div>
        <nav
          aria-label="Main"
          className="hidden rounded-full border border-mist-50/10 bg-night-900/55 p-1 backdrop-blur-xl md:block"
        >
          <NavLinks route={route} id="top" compact={false} />
        </nav>
        {config.demo ? (
          <span
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-mist-50/12 bg-night-900/55 px-3.5 py-1.5 text-xs font-medium text-mist-200 backdrop-blur-xl"
            title="No API is configured, so the app is showing built-in sample data."
          >
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-runway" />
            Demo<span className="hidden sm:inline"> data</span>
          </span>
        ) : (
          <span className="hidden items-center gap-2 rounded-full border border-mist-50/12 bg-night-900/55 px-3.5 py-1.5 text-xs font-medium text-mist-200 backdrop-blur-xl sm:inline-flex">
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-risk-low" />
            Live
          </span>
        )}
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="mt-20 flex flex-wrap items-end justify-between gap-6 border-t border-mist-50/15 pt-8 text-sm text-mist-200">
        <p className="max-w-xl">
          Dense fog means visibility under 550 m. A forecast is a probability, not a promise: check
          with your airline before you travel.
        </p>
        <p className="display text-2xl text-mist-200">
          All times in <em>IST</em>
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
