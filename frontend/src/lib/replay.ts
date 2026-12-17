/** Scoring one replayed forecast against what was observed, in plain counts. */
import { HIGH_MIN } from './risk'
import { HOUR_MS } from './time'
import type { HourRisk } from './trip'
import type { ReplayNight } from './types'

export interface ReplayScore {
  /** Observed dense-fog hours that were still in the future when the forecast was issued. */
  fogHours: number
  /** Of those, how many the forecast flagged at 30% or more. */
  caught: number
  /** Hours flagged at 30% or more in which no dense fog was observed. */
  falseAlarms: number
  /** Hours from issue time to the first observed fog hour; null if fog had already begun. */
  leadHours: number | null
  peak: HourRisk | null
}

export function replayHours(night: ReplayNight, issueIndex: number): HourRisk[] {
  const issue = night.issues[issueIndex]
  if (!issue) return []
  return issue.hours
    .map((h) => ({ time: new Date(h.target_time), probability: h.p_low_vis }))
    .filter((h) => !Number.isNaN(h.time.getTime()) && Number.isFinite(h.probability))
    .sort((a, b) => a.time.getTime() - b.time.getTime())
}

export function scoreIssue(night: ReplayNight, issueIndex: number): ReplayScore {
  const issue = night.issues[issueIndex]
  const hours = replayHours(night, issueIndex)
  const issued = issue ? new Date(issue.issue_time).getTime() : 0
  const byTime = new Map(hours.map((h) => [h.time.getTime(), h.probability]))
  let fogHours = 0
  let caught = 0
  let falseAlarms = 0
  let firstFog: number | null = null
  let peak: HourRisk | null = null
  for (const observation of night.observations) {
    const time = new Date(observation.time).getTime()
    if (time <= issued || observation.low_vis === null) continue
    const probability = byTime.get(time)
    if (probability === undefined) continue
    if (peak === null || probability > peak.probability) peak = { time: new Date(time), probability }
    const flagged = probability >= HIGH_MIN
    if (observation.low_vis) {
      fogHours += 1
      if (flagged) caught += 1
      if (firstFog === null || time < firstFog) firstFog = time
    } else if (flagged) {
      falseAlarms += 1
    }
  }
  return {
    fogHours,
    caught,
    falseAlarms,
    leadHours: firstFog === null ? null : Math.round((firstFog - issued) / HOUR_MS),
    peak,
  }
}
