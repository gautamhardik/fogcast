/**
 * What dense fog means for landings at each airport.
 *
 * Fogcast forecasts visibility under 550 m, the usual floor for a Category I instrument
 * landing. A runway with a Category III system lets suitably equipped aircraft with trained
 * crews keep landing below that, so the same fog disrupts fewer flights there.
 *
 * Source: the Ministry of Civil Aviation's reply in the Lok Sabha, February 2024
 * (https://www.pib.gov.in/PressReleasePage.aspx?PRID=2004056), which lists the airports with
 * Category III runways: Delhi, Lucknow, Jaipur, Amritsar, Kolkata and Bengaluru. The other
 * airports here are not on that list; their exact category is not stated, so none is claimed.
 */
const CAT_III = new Set(['VIDP', 'VILK', 'VIJP', 'VIAR', 'VECC'])

export function hasCatIII(code: string): boolean {
  return CAT_III.has(code)
}

/** One sentence on what an hour of dense fog does to flights at this airport. */
export function fogConsequence(code: string): string {
  return hasCatIII(code)
    ? 'This airport has a Category III landing system: equipped aircraft with trained crews can still land in dense fog, while other flights wait or divert.'
    : 'This airport is not among those with a Category III landing system, so dense fog is more likely to stop landings here until it lifts.'
}
