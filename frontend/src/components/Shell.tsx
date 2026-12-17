import { motion } from 'motion/react'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { config } from '../config'
import { routeHref, type Route } from '../hooks/useHashRoute'
import { ChatIcon, FogIcon, PlaneIcon, ReplayIcon } from './icons'
import { cx } from './cx'

const NAV: { route: Route; label: string; short: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
  { route: 'forecast', label: 'Forecast', short: 'Forecast', icon: FogIcon },
  { route: 'trip', label: 'Trip check', short: 'Trip', icon: PlaneIcon },
  { route: 'assistant', label: 'Assistant', short: 'Ask', icon: ChatIcon },
  { route: 'replay', label: 'Replay', short: 'Replay', icon: ReplayIcon },
]

function NavLinks({ route, id, compact }: { route: Route; id: string; compact: boolean }) {
  return (
    <ul className={cx('flex items-center', compact ? 'justify-between gap-1' : 'gap-1')}>
      {NAV.map((item) => {
        const active = item.route === route
        const Icon = item.icon
        return (
          <li key={item.route} className={compact ? 'flex-1' : undefined}>
            <a
              href={routeHref(item.route)}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'relative flex items-center justify-center gap-2 rounded-full font-semibold transition-colors duration-300',
                compact ? 'min-h-12 flex-col gap-0.5 px-2 text-[11px]' : 'min-h-10 px-4 text-sm',
                active ? 'text-night-950' : 'text-mist-200 hover:text-mist-50',
              )}
            >
              {active && (
                <motion.span
                  layoutId={`${id}-active`}
                  className="absolute inset-0 rounded-full bg-mist-50 shadow-[0_0_28px_rgb(139_216_255/0.45)]"
                  transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                />
              )}
              <Icon className="relative" width={compact ? 20 : 18} height={compact ? 20 : 18} />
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
    <div className="relative mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-4 pb-28 sm:px-6 md:pb-12">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-mist-50 focus:px-4 focus:py-2 focus:text-night-950"
      >
        Skip to content
      </a>
      <header className="flex items-center justify-between gap-4 py-5">
        <a href="#/" className="group flex items-center gap-3" aria-label="Fogcast home">
          <span className="glass grid h-10 w-10 place-items-center rounded-2xl">
            <FogIcon className="text-mist-50 transition-transform duration-500 group-hover:translate-x-0.5" />
          </span>
          <span className="leading-tight">
            <span className="display block text-2xl text-mist-50">Fogcast</span>
            <span className="block text-[11px] font-semibold tracking-[0.18em] text-mist-300">
              DELHI IGI · VIDP
            </span>
          </span>
        </a>
        <nav aria-label="Main" className="glass hidden rounded-full p-1 md:block">
          <NavLinks route={route} id="top" compact={false} />
        </nav>
        {config.demo ? (
          <span
            className="inline-flex items-center gap-2 rounded-full border border-beacon/40 bg-beacon/15 px-3 py-1.5 text-xs font-semibold text-beacon"
            title="No API is configured, so the app is showing built-in sample data."
          >
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-beacon" />
            Demo data
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-full border border-risk-low/30 bg-risk-low/10 px-3 py-1.5 text-xs font-semibold text-risk-low">
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-risk-low" />
            Live
          </span>
        )}
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="mt-12 flex flex-wrap items-center justify-between gap-2 text-xs text-mist-400">
        <p>
          Dense fog means visibility under 550 m. A forecast is a probability, not a promise: check
          with your airline before you travel.
        </p>
        <p>All times in IST.</p>
      </footer>

      <nav
        aria-label="Main"
        className="glass fixed inset-x-3 bottom-3 z-40 rounded-full p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:hidden"
      >
        <NavLinks route={route} id="dock" compact />
      </nav>
    </div>
  )
}
