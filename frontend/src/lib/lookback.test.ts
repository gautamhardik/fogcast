import { describe, expect, it } from 'vitest'
import { scoreLookback } from './lookback'

const at = (hour: number) => new Date(Date.UTC(2026, 11, 19, hour))
const obs = (hour: number, low: boolean | null) => ({ time: at(hour).toISOString(), vis_m: low ? 200 : 4000, low_vis: low })

describe('scoreLookback', () => {
  const forecast = [
    { time: at(1), probability: 0.6 },
    { time: at(2), probability: 0.1 },
    { time: at(3), probability: 0.4 },
    { time: at(4), probability: 0.05 },
    { time: at(9), probability: 0.9 },
  ]

  it('counts fog hours caught and flagged hours that stayed clear', () => {
    const result = scoreLookback(forecast, [obs(1, true), obs(2, true), obs(3, false), obs(4, false)], at(5))
    expect(result.hours).toHaveLength(4)
    expect(result.fogHours).toEqual([at(1), at(2)])
    expect(result.caught).toBe(1)
    expect(result.falseAlarms).toBe(1)
  })

  it('leaves out hours still ahead and hours with no report', () => {
    const result = scoreLookback(forecast, [obs(1, true), obs(2, null), obs(9, true)], at(5))
    expect(result.hours.map((h) => h.time)).toEqual([at(1)])
  })
})
