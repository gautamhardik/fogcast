import { describe, expect, it } from 'vitest'
import { isOver, markSeen, watchStatus, type Watch } from './watch'

const flight = new Date(Date.UTC(2026, 11, 20, 1, 0))
const hoursAt = (p: number) =>
  Array.from({ length: 12 }, (_, i) => ({ time: new Date(flight.getTime() + (i - 6) * 3_600_000), probability: p }))
const watch: Watch = {
  station: 'VIDP',
  city: 'Delhi',
  when: flight.toISOString(),
  direction: 'departure',
  international: false,
  travelMinutes: 60,
  seenProbability: 0.2,
  seenLeaveAt: null,
}

describe('watched flight', () => {
  it('reports a rise into a higher band as changed and worse', () => {
    const status = watchStatus(watch, hoursAt(0.45))
    expect(status?.points).toBe(25)
    expect(status?.changed).toBe(true)
    expect(status?.worse).toBe(true)
    expect(status?.plan).not.toBeNull()
  })

  it('ignores a small move inside the same band', () => {
    const status = watchStatus(watch, hoursAt(0.24))
    expect(status?.changed).toBe(false)
    expect(status?.worse).toBe(false)
  })

  it('reports how far the leave-by time moved once marked as seen', () => {
    const before = watchStatus(watch, hoursAt(0.05))
    if (!before) throw new Error('the forecast should cover the flight')
    const seen = markSeen(watch, before)
    const after = watchStatus(seen, hoursAt(0.6))
    expect(after?.leaveShiftMinutes).toBeLessThan(0)
  })

  it('has no status when the forecast does not reach the flight', () => {
    expect(watchStatus({ ...watch, when: new Date(Date.UTC(2027, 0, 5)).toISOString() }, hoursAt(0.5))).toBeNull()
  })

  it('is over an hour after the flight', () => {
    expect(isOver(watch, new Date(flight.getTime() + 30 * 60_000))).toBe(false)
    expect(isOver(watch, new Date(flight.getTime() + 2 * 3_600_000))).toBe(true)
  })
})
