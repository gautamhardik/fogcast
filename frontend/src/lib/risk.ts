/**
 * Risk bands from the calibrated model's alert analysis on the held-out winters: a 0.30
 * threshold gave the best critical success index 13–24 h ahead, so >= 0.30 is "high"; below
 * 0.10 fog is unlikely enough to call "low". Same constants as backend/agent/logic.py.
 */

import { tr } from './i18n'
export const LOW_MAX = 0.1
export const HIGH_MIN = 0.3
/** Visibility below this (metres) counts as dense fog for the forecast target. */
export const LOW_VIS_M = 550

export type RiskBand = 'low' | 'moderate' | 'high'

export function riskBand(probability: number): RiskBand {
  if (probability >= HIGH_MIN) return 'high'
  if (probability >= LOW_MAX) return 'moderate'
  return 'low'
}

export const BAND_LABEL: Record<RiskBand, string> = {
  low: tr('Low'),
  moderate: tr('Moderate'),
  high: tr('High'),
}

export const BAND_ADVICE: Record<RiskBand, string> = {
  low: tr('Dense fog is unlikely.'),
  moderate: tr('Dense fog is possible. Keep an eye on updates.'),
  high: tr('Dense fog is likely. Expect delays and plan extra time.'),
}

/** Colours tuned for the dark glass UI; each passes 4.5:1 on the panel background. */
export const BAND_COLOR: Record<RiskBand, string> = {
  low: '#7fe3d0',
  moderate: '#ffc04d',
  high: '#ff6a55',
}

/** "45%"; values under 1% read "<1%" so a tiny risk is not shown as zero. */
export function fmtPercent(probability: number): string {
  const pct = Math.round(probability * 100)
  if (pct === 0 && probability > 0) return '<1%'
  return `${pct}%`
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}
