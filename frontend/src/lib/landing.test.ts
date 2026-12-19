import { describe, expect, it } from 'vitest'
import { fogConsequence, hasCatIII } from './landing'

describe('landing systems', () => {
  it('knows the five covered airports on the Category III list', () => {
    expect(['VIDP', 'VILK', 'VIJP', 'VIAR', 'VECC'].every(hasCatIII)).toBe(true)
    expect(['VEBN', 'VEPT', 'VEGT'].some(hasCatIII)).toBe(false)
  })

  it('words the consequence differently for each kind', () => {
    expect(fogConsequence('VIDP')).toContain('can still land')
    expect(fogConsequence('VEBN')).toContain('more likely to stop landings')
  })
})
