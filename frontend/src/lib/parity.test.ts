/**
 * The trip logic exists twice: in Python for the assistant (backend/agent/logic.py) and here
 * for the instant trip check. Both test suites check the same expected outputs, so the two
 * cannot drift apart unnoticed.
 */
import { describe, expect, it } from 'vitest'
import cases from '../../../shared/trip_parity.json'
import { riskBand, type RiskBand } from './risk'
import { shareLinks } from './share'
import { fmtIst } from './time'
import { leaveBy } from './trip'

describe('parity with the backend trip logic', () => {
  it('bands risk the same way', () => {
    for (const c of cases.risk_band) expect(riskBand(c.p), `p=${c.p}`).toBe(c.band)
  })

  it('computes the same leave-by plan', () => {
    for (const c of cases.leave_by) {
      const plan = leaveBy(new Date(c.departure), c.band as RiskBand, c.travel_minutes, c.international)
      expect(plan.leaveBy).toBe(c.leave_by)
      expect(plan.leaveByIso).toBe(c.leave_by_iso)
      expect(plan.breakdownMinutes).toEqual({
        airportBuffer: c.breakdown.airport_buffer,
        travel: c.breakdown.travel,
        fogMargin: c.breakdown.fog_margin,
      })
    }
  })

  it('builds identical share links', () => {
    for (const c of cases.share_links) {
      expect(shareLinks(c.text)).toEqual({ whatsapp: c.whatsapp, sms: c.sms, email: c.email, text: c.body })
    }
  })

  it('formats IST times the same way', () => {
    for (const c of cases.fmt_ist) expect(fmtIst(new Date(c.utc))).toBe(c.text)
  })
})
