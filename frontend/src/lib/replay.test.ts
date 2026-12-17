import { describe, expect, it } from 'vitest'
import { replayHours, scoreIssue } from './replay'
import type { ReplayNight } from './types'

const at = (hour: number): string => new Date(Date.UTC(2026, 0, 9, hour)).toISOString()

const night: ReplayNight = {
  night: '2026-01-10',
  station: 'VIDP',
  issues: [
    {
      issue_time: at(12),
      hours: [
        { target_time: at(13), p_low_vis: 0.05 },
        { target_time: at(14), p_low_vis: 0.4 },
        { target_time: at(15), p_low_vis: 0.6 },
        { target_time: at(16), p_low_vis: 0.2 },
      ],
    },
    { issue_time: at(15), hours: [{ target_time: at(16), p_low_vis: 0.7 }] },
  ],
  observations: [
    { time: at(12), vis_m: 3000, low_vis: false },
    { time: at(13), vis_m: 2000, low_vis: false },
    { time: at(14), vis_m: 900, low_vis: false },
    { time: at(15), vis_m: 300, low_vis: true },
    { time: at(16), vis_m: 200, low_vis: true },
  ],
}

describe('scoreIssue', () => {
  it('counts caught fog hours and false alarms after the issue time', () => {
    const score = scoreIssue(night, 0)
    expect(score).toMatchObject({ fogHours: 2, caught: 1, falseAlarms: 1, leadHours: 3 })
    expect(score.peak?.probability).toBe(0.6)
  })

  it('ignores hours that were already past when the forecast was issued', () => {
    expect(scoreIssue(night, 1)).toMatchObject({ fogHours: 1, caught: 1, falseAlarms: 0, leadHours: 1 })
  })

  it('returns nothing for a missing issue', () => {
    expect(replayHours(night, 9)).toEqual([])
    expect(scoreIssue(night, 9).peak).toBeNull()
  })
})
