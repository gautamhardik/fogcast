/**
 * How well the model did at each airport on the two test winters, for warning people where its
 * forecast deserves less trust. The figures come from the committed track record, so they
 * change with the model and are never typed in by hand.
 */
import trackRecord from '../data/trackRecord.json'

/** Below this share of dense-fog hours caught, the forecast is flagged as low confidence. */
export const LOW_CONFIDENCE_CATCH_RATE = 1 / 3

interface StationAlert {
  alert?: { pod?: number }
}

/**
 * The share of dense-fog hours 13-24 h ahead that the 30% alert caught at this airport on the
 * test winters, or null when the airport has no record.
 */
export function catchRate(code: string): number | null {
  const stations = (trackRecord as { stations?: Record<string, StationAlert> }).stations ?? {}
  const pod = stations[code]?.alert?.pod
  return typeof pod === 'number' ? pod : null
}

export function isLowConfidence(code: string): boolean {
  const rate = catchRate(code)
  return rate !== null && rate < LOW_CONFIDENCE_CATCH_RATE
}
