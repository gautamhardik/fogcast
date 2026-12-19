import { useEffect, useState } from 'react'

const SAMPLE_MS = 4000
/** Below this the scene drops to its lighter build; below the second it stops moving. */
const LITE_BELOW_FPS = 38
const STILL_BELOW_FPS = 22

/**
 * Watches how fast the device really draws the scene and steps it down when it struggles:
 * 0 full, 1 lighter fog and lower resolution, 2 a still picture. The scene runs on the
 * visitor's own graphics chip, so a weak laptop should get a calm page, not a stuttering one.
 * A sample taken while the tab was hidden is thrown away: browsers stop drawing hidden tabs.
 */
export function useFrameBudget(active: boolean): 0 | 1 | 2 {
  const [level, setLevel] = useState<0 | 1 | 2>(0)

  useEffect(() => {
    if (!active || level === 2) return
    let frames = 0
    let spoiled = document.hidden
    let raf = 0
    const count = () => {
      frames += 1
      raf = requestAnimationFrame(count)
    }
    const onVisibility = () => {
      spoiled = true
    }
    document.addEventListener('visibilitychange', onVisibility)
    raf = requestAnimationFrame(count)
    const timer = window.setTimeout(() => {
      cancelAnimationFrame(raf)
      if (spoiled || document.hidden) return
      const fps = (frames * 1000) / SAMPLE_MS
      if (level === 0 && fps < LITE_BELOW_FPS) setLevel(1)
      else if (level === 1 && fps < STILL_BELOW_FPS) setLevel(2)
    }, SAMPLE_MS)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active, level])

  return level
}
