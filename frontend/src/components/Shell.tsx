import { motion } from 'motion/react'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { config } from '../config'
import { routeHref, type Route } from '../hooks/useHashRoute'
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
    <ul className={cx('flex items-stretch', compact ? 'justify-between' : 'gap-1')}>
      {NAV.map((item, i) => {
        const active = item.route === route
        const Icon = item.icon
        return (
          <li key={item.route} className={compact ? 'flex-1' : undefined}>
            <a
              href={routeHref(item.route)}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'mono group relative flex items-center justify-center uppercase tracking-[0.14em] transition-colors duration-300',
                compact ? 'min-h-14 flex-col gap-1 px-1 text-[10px]' : 'min-h-11 gap-2 px-4 text-xs',
                active ? 'text-night-950' : 'text-mist-200 hover:text-mist-50',
              )}
            >
              {active && (
                <motion.span
                  layoutId={`${id}-active`}
                  className="absolute inset-0 bg-runway shadow-[0_0_34px_rgb(255_90_31/0.7)]"
                  transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                />
              )}
              {compact ? (
                <Icon className="relative" width={20} height={20} />
              ) : (
                <span className={cx('relative', active ? 'text-night-950/70' : 'text-runway')}>0{i + 1}</span>
              )}
              <span className="relative font-bold">{compact ? item.short : item.label}</span>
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
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-mist-50 focus:px-4 focus:py-2 focus:text-night-950"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 -mx-4 flex h-20 items-center justify-between gap-4 bg-gradient-to-b from-night-950 via-night-950/80 to-transparent px-4 sm:-mx-6 sm:px-6">
        <a href="#/" className="group flex items-center gap-3" aria-label="Fogcast home">
          <span className="relative grid h-10 w-10 place-items-center bg-runway text-night-950">
            <FogIcon className="transition-transform duration-500 group-hover:translate-x-1" />
          </span>
          <span className="leading-none">
            <span className="display block text-3xl text-mist-50">Fogcast</span>
            <span className="mono mt-1 block text-[10px] tracking-[0.22em] text-mist-300">VIDP · DELHI IGI</span>
          </span>
        </a>
        <nav aria-label="Main" className="hidden border border-mist-50/15 bg-night-950/70 backdrop-blur-xl md:block">
          <NavLinks route={route} id="top" compact={false} />
        </nav>
        {config.demo ? (
          <span
            className="mono inline-flex items-center gap-2 border border-beacon/50 bg-night-950/70 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.2em] text-beacon backdrop-blur-xl"
            title="No API is configured, so the app is showing built-in sample data."
          >
            <span className="h-2 w-2 animate-blink bg-beacon" />
            Demo data
          </span>
        ) : (
          <span className="mono inline-flex items-center gap-2 border border-risk-low/40 bg-night-950/70 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.2em] text-risk-low backdrop-blur-xl">
            <span className="h-2 w-2 animate-blink bg-risk-low" />
            Live
          </span>
        )}
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="mono mt-16 flex flex-wrap items-center justify-between gap-2 border-t border-mist-50/15 pt-5 text-[11px] uppercase tracking-[0.12em] text-mist-400">
        <p className="max-w-2xl">
          Dense fog means visibility under 550 m. A forecast is a probability, not a promise: check
          with your airline before you travel.
        </p>
        <p>All times in IST.</p>
      </footer>

      <nav
        aria-label="Main"
        className="fixed inset-x-3 bottom-3 z-40 border border-mist-50/15 bg-night-950/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
      >
        <NavLinks route={route} id="dock" compact />
      </nav>
    </div>
  )
}
