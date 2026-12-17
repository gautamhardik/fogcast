/** Same cases as backend/tests/test_agent_logic.py, so both implementations stay in step. */
import { describe, expect, it } from 'vitest'
import { riskBand } from './risk'
import { icsEvent, safeShareHref, shareLinks } from './share'
import { fmtIst, HOUR_MS, istIso, parseIst } from './time'
import { assess, hoursFromItem, leaveBy, outlook, saferWindows } from './trip'

const NOW = new Date('2026-12-17T20:00:00Z') // 18 Dec 01:30 IST

function item(probs: number[]) {
  return {
    issue_time: NOW.toISOString(),
    hours: probs.map((p, i) => ({
      target_time: new Date(NOW.getTime() + (i + 1) * HOUR_MS).toISOString(),
      p_low_vis: p,
    })),
  }
}

const fill = (n: number, p: number): number[] => Array.from({ length: n }, () => p)
const HOURS = hoursFromItem(item([...fill(4, 0.02), 0.15, 0.45, 0.35, ...fill(41, 0.03)]))

describe('risk bands', () => {
  it('uses 0.10 and 0.30 as inclusive lower bounds', () => {
    expect([0.05, 0.1, 0.29, 0.3].map(riskBand)).toEqual(['low', 'moderate', 'moderate', 'high'])
  })
})

describe('parseIst', () => {
  it('reads full dates and the next occurrence of a clock time', () => {
    expect(istIso(parseIst('2026-12-19 06:05', NOW))).toBe('2026-12-19T06:05+05:30')
    expect(istIso(parseIst('2026-12-19T06:05 IST', NOW))).toBe('2026-12-19T06:05+05:30')
    expect(istIso(parseIst('06:05', NOW)).slice(0, 10)).toBe('2026-12-18') // later today
    expect(istIso(parseIst('01:00', NOW)).slice(0, 10)).toBe('2026-12-19') // already passed
    expect(() => parseIst('tomorrow morning', NOW)).toThrow(/Could not read/)
  })

  it('re-anchors a wrong year to the one closest to now', () => {
    expect(istIso(parseIst('2020-12-19 06:05', NOW))).toBe('2026-12-19T06:05+05:30')
  })

  it('formats like the backend', () => {
    expect(fmtIst(NOW)).toBe('Fri 18 Dec, 01:30 IST')
  })
})

describe('assess', () => {
  it('uses the departure window and reports the band', () => {
    // 08:05 IST on 18 Dec = 02:35 UTC; window 23:35..03:35 UTC includes the 0.45 hour.
    const result = assess(HOURS, parseIst('2026-12-18 08:05', NOW), 'departure')
    expect(result.covered && result.band).toBe('high')
    expect(result.covered && result.peakProbability).toBe(0.45)
    // 06:05 IST = 00:35 UTC; window 21:35..01:35 UTC peaks at 0.15.
    const early = assess(HOURS, parseIst('2026-12-18 06:05', NOW), 'departure')
    expect(early.covered && early.band).toBe('moderate')
    expect(early.covered && early.peakProbability).toBe(0.15)
  })

  it('uses one hour either side for arrivals', () => {
    // 06:05 IST arrival: window 23:35..01:35 UTC holds only the 0.15 hour (01:00 UTC).
    const result = assess(HOURS, parseIst('2026-12-18 06:05', NOW), 'arrival')
    expect(result.covered && result.rows.length).toBe(2)
    expect(result.covered && result.peakProbability).toBe(0.15)
  })

  it('says when the time is outside the forecast', () => {
    const result = assess(HOURS, parseIst('2026-12-25 06:05', NOW), 'arrival')
    expect(result.covered).toBe(false)
    expect(!result.covered && result.note).toContain('outside the current forecast')
  })
})

describe('outlook', () => {
  it('finds the peak hour in a window', () => {
    const result = outlook(HOURS, parseIst('02:00', NOW), parseIst('08:00', NOW))
    expect(result.covered && result.peakBand).toBe('high')
  })
})

describe('saferWindows', () => {
  it('skips the foggy hours', () => {
    const windows = saferWindows(HOURS, new Date(NOW.getTime() + 6 * HOUR_MS), 6)
    expect(windows).toHaveLength(2)
    expect(windows.every((w) => w.maxProbability < 0.1)).toBe(true)
  })

  it('drops runs shorter than two hours and breaks on gaps', () => {
    const gappy = hoursFromItem(item([0.02, 0.5, 0.02, 0.02, 0.5]))
    const windows = saferWindows(gappy, new Date(NOW.getTime() + 3 * HOUR_MS), 12)
    expect(windows).toHaveLength(1)
    expect(windows[0]?.from).toBe('Fri 18 Dec, 04:30 IST')
  })
})

describe('leaveBy', () => {
  it('adds the fog margin', () => {
    const departure = parseIst('2026-12-18 06:05', NOW)
    const plan = leaveBy(departure, 'high', 50)
    expect(plan.breakdownMinutes).toEqual({ airportBuffer: 120, travel: 50, fogMargin: 45 })
    expect(plan.leaveByIso).toBe('2026-12-18T02:30+05:30')
    expect(() => leaveBy(departure, 'low', 1)).toThrow()
  })

  it('uses the longer airport buffer for international flights', () => {
    const plan = leaveBy(parseIst('2026-12-18 06:05', NOW), 'low', 60, true)
    expect(plan.breakdownMinutes).toEqual({ airportBuffer: 180, travel: 60, fogMargin: 0 })
    expect(plan.leaveByIso).toBe('2026-12-18T02:05+05:30')
  })
})

describe('share links', () => {
  it('are encoded like the backend', () => {
    const links = shareLinks('Landing 09:00 & safe')
    expect(links.whatsapp).toBe('https://wa.me/?text=Landing%2009%3A00%20%26%20safe')
    expect(links.email.startsWith('mailto:?subject=Travel%20update&body=')).toBe(true)
    expect(() => shareLinks('  ')).toThrow()
  })

  it('only allow the expected link schemes', () => {
    expect(safeShareHref('whatsapp', 'https://wa.me/?text=hi')).not.toBeNull()
    expect(safeShareHref('whatsapp', 'javascript:alert(1)')).toBeNull()
    expect(safeShareHref('email', 'https://example.com')).toBeNull()
    expect(safeShareHref('sms', 'sms:?&body=hi')).toBe('sms:?&body=hi')
  })
})

describe('icsEvent', () => {
  it('is valid and escaped', () => {
    const ics = icsEvent('Leave, now; please', parseIst('2026-12-18 02:30', NOW))
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('DTSTART:20261217T210000Z')
    expect(ics).toContain('SUMMARY:Leave\\, now\\; please')
  })
})
