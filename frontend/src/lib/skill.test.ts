import { describe, expect, it } from 'vitest'
import { catchRate, isLowConfidence } from './skill'

describe('per-airport confidence', () => {
  it('reads the catch rate from the track record', () => {
    expect(catchRate('VIDP')).toBeGreaterThan(0.5)
    expect(catchRate('XXXX')).toBeNull()
  })

  it('flags only airports where the alert caught under a third of fog hours', () => {
    expect(isLowConfidence('VIDP')).toBe(false)
    expect(isLowConfidence('VIAR')).toBe(false)
    expect(isLowConfidence('VEGT')).toBe(true)
    expect(isLowConfidence('XXXX')).toBe(false)
  })
})
